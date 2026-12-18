import { FaceSuccess } from './FaceSuccess';
import { ApiError } from '../api';
import { PdfPortrait } from './PdfPortrait';
import { useEffect, useRef, useState } from 'react';
import type { Config, Human } from '@vladmandic/human';
import { Camera, CircleX, AlertTriangle, Upload, X, RotateCcw, ScanFace } from 'lucide-react';
import { useLocale } from '../locale';

type MatchOutcome = 'success' | 'face_mismatch';
type ScanState = 'idle' | 'scanning' | 'matched' | 'mismatch' | 'error';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_SCAN_MS = 45000;
const SCAN_INTERVAL_MS = 80;
// FaceRes distance alone can overrate pairs with small descriptor magnitudes.
// Compare direction as well. Keep descriptors in memory for this scan only.
function cosine(a:number[],b:number[]){
  if(a.length!==1024||b.length!==a.length)return NaN;
  let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){
    dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];
  }
  return Math.min(1,dot/Math.sqrt(aa*bb));
}

type ScanSummary={samples:number; duration_ms:number; median:number; minimum:number};


const HUMAN_CONFIG: Partial<Config> = {
  modelBasePath: '/nid-preview/models/',
  async: true,
  warmup: 'none',
  debug: false,
  cacheSensitivity: 0,
  deallocate: true,
  filter: { enabled: true, equalization: true },
  face: {
    enabled: true,
    detector: {
      modelPath: 'blazeface.json',
      rotation: true,
      maxDetected: 5,
      minConfidence: 0.3,
      skipFrames: 0,
      skipTime: 0,
    },
    mesh: { enabled: true, modelPath: 'facemesh.json' },
    iris: { enabled: false },
    emotion: { enabled: false },
    description: { enabled: true, modelPath: 'faceres.json', skipFrames: 0, skipTime: 0 },
    antispoof: { enabled: false },
    liveness: { enabled: false },
  },
  body: { enabled: false },
  hand: { enabled: false },
  object: { enabled: false },
  gesture: { enabled: false },
  segmentation: { enabled: false },
};

let humanLoader: Promise<Human> | undefined;
function loadHuman(): Promise<Human> {
  if (!humanLoader) {
    humanLoader = (async () => {
      const { Human: HumanCtor } = await import('@vladmandic/human');
      const instance = new HumanCtor(HUMAN_CONFIG);
      await instance.load();
      return instance;
    })().catch((error) => {
      humanLoader = undefined;
      throw error;
    });
  }
  return humanLoader;
}

function frame(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, 960 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const initialPrompt = 'Center your face and look straight ahead.';
const liftPrompt = 'Lift your chin slightly.';
const holdPrompt = 'Hold still with your chin raised.';
const completePrompt = 'Face scan complete.';
const captureMs = 10_000;
const baselineMs = 2_000;

function FaceGuide({ prompt }: { prompt: string }) {
  const lifted = prompt === liftPrompt || prompt === holdPrompt || prompt === completePrompt;
  return (
    <svg className="scan-guide" viewBox="0 0 56 48" aria-hidden="true">
      <path d="M6 47q2-13 16-13t16 13" fill="#78d9aa"/>
      <rect x="18" y="28" width="9" height="11" rx="4" fill="#d99468"/>
      <ellipse cx="22" cy="20" rx="15" ry="17" fill="#ffcb95"/>
      <path d="M7 21Q2 2 22 2t15 19l-6-10q-6 6-18 5l-5 7" fill="#392b26"/>
      <g className={prompt === liftPrompt ? 'guide-lift' : undefined} transform={lifted ? 'translate(0 -5)' : undefined} fill="#382d27">
        <circle cx="16" cy="22" r="1.7"/><circle cx="28" cy="22" r="1.7"/>
        <path d="M19 28q3 3 6 0" fill="none" stroke="#793b32" strokeWidth="1.6" strokeLinecap="round"/>
      </g>
      {prompt === liftPrompt && <path d="M47 29V10m-6 6 6-6 6 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none"/>}
    </svg>
  );
}

function brightness(canvas: HTMLCanvasElement, box: number[]) {
  const [x, y, width, height] = box;
  const sample = document.createElement('canvas');
  sample.width = sample.height = 16;
  const ctx = sample.getContext('2d')!;
  ctx.drawImage(canvas, x, y, width, height, 0, 0, 16, 16);
  const pixels = ctx.getImageData(0, 0, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    sum += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
  }
  return sum / 256;
}

export function NidComparison({ onResult }: { onResult?: (outcome: MatchOutcome, scan?:ScanSummary) => Promise<void> }) {
  const { t } = useLocale();
  const camera = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const [pdf,setPdf] = useState<File | null>(null);
  const [pdfVersion,setPdfVersion] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const percent = progress;

  function stop() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (camera.current) camera.current.srcObject = null;
  }

  useEffect(() => () => {
    generation.current++;
    stop();
  }, []);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  useEffect(() => {
    if (active) camera.current?.closest('.face-scan')?.scrollIntoView({block:'center'});
  }, [active]);

  async function runAutoScan(selectedFile: File, id: number) {
    const video = camera.current;
    if (!video) return;

    setScanState('scanning');
    setProgress(0);
    setMessage('Checking the portrait…');

    try {
      const bitmap = await createImageBitmap(selectedFile);
      let portrait: HTMLCanvasElement;
      try {
        portrait = frame(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }

      const human = await loadHuman();
      const docResult = await human.detect(portrait);
      if (id !== generation.current) return;

      const docFaces = docResult.face ?? [];
      const docEmbedding = docFaces.length === 1 ? docFaces[0]?.embedding : undefined;
      if (docFaces.length !== 1 || docEmbedding?.length!==1024 || !Number.isFinite(cosine(docEmbedding,docEmbedding)) || Math.min(...docFaces[0].box.slice(2))<64) {
        stop();
        setActive(false);
        setScanState('error');
        setMessage('Choose a clear crop showing one NID portrait.');
        return;
      }

      const deadline = performance.now() + MAX_SCAN_MS;
      let baseline: {yaw: number; pitch: number} | undefined;
      let hold: { yaw: number; pitch: number; start: number } | undefined;
      let captured = 0;
      let lastValid: number | undefined;
      let highWater = 0;
      function advance(next: number) {
        if (next <= highWater) return;
        highWater = next;
        setProgress(next);
      }
      let consecutive = 0;
      let lowScores = 0;
      let review = false;
      let matched = false;
      let scan:ScanSummary|undefined;
      const scores:number[]=[];
      let interruptions=0;
      let hint = initialPrompt;
      let displayed = hint;
      let pending = hint;
      let pendingSince = 0;
      let previousFrame = -1;
      setMessage(hint);
      while (performance.now() < deadline) {
        if (id !== generation.current || !video.srcObject) return;
        // Short detection dips must not replace a movement cue on every frame.
        if (hint !== pending) {
          pending = hint;
          pendingSince = performance.now();
        }
        if (hint !== displayed && performance.now() - pendingSince >= 400) {
          displayed = hint;
          setMessage(hint);
        }
        await new Promise(resolve => setTimeout(resolve, SCAN_INTERVAL_MS));
        if (id !== generation.current) return;
        // Count only intervals between consecutive usable camera frames.
        const previousValid = lastValid;
        lastValid = undefined;
        if (document.hidden || !video.videoWidth || !video.videoHeight || video.currentTime === previousFrame) {
          hold = undefined;
          consecutive = 0;
          continue;
        }
        previousFrame = video.currentTime;
        const selfie = frame(video, video.videoWidth, video.videoHeight);
        const detection = await human.detect(selfie);
        if (id !== generation.current) return;
        const face = detection.face[0];
        if (detection.face.length > 1) {
          review = false;
          hint = 'Multiple faces detected. Keep only yourself in view.';
          break;
        }
        if (!face?.embedding?.length || face.mesh.length < 468 || !face.rotation) {
          if(baseline && ++interruptions>=4){review=true;break}
          hold = undefined;
          consecutive = lowScores = 0;
          hint = initialPrompt;
          continue;
        }
        interruptions=0;
        const [x, y, w, h] = face.boxRaw;
        if (w < 0.18 || h < 0.2 || Math.abs(x + w/2 - 0.5) > 0.25 || Math.abs(y + h/2 - 0.5) > 0.25) {
          hold = undefined;
          consecutive = lowScores = 0;
          hint = 'Move closer and center your face.';
          continue;
        }
        const light = brightness(selfie, face.box);
        if (light < 42 || light > 235) {
          hold = undefined;
          consecutive = lowScores = 0;
          hint = 'Use even light on your face.';
          continue;
        }
        const {yaw, pitch} = face.rotation.angle;
        const score = human.match.similarity(docEmbedding, face.embedding);
        const alignment=cosine(docEmbedding,face.embedding);
        if (![score, alignment, yaw, pitch].every(Number.isFinite)) {
          hold = undefined;
          consecutive = lowScores = 0;
          hint = initialPrompt;
          continue;
        }
        if (alignment < 0.58 || score < 0.48) {
          hold = undefined;
          consecutive = 0;
          review = alignment>=0.45 && score>=0.4;
          hint = 'Uncertain match. Review your portrait and try again.';
          // Never combine progress from different identities.
          if (baseline || ++lowScores>=4) {
            if (!review) lowScores=4;
            break;
          }
          captured=0;
          scores.length=0;
          continue;
        }
        review = false;
        lowScores = 0;
        const now = performance.now();
        const delta = previousValid === undefined ? 0 : Math.min(600, now - previousValid);
        if (!baseline) {
          hint = initialPrompt;
          if (Math.abs(yaw) > 0.25 || Math.abs(pitch) > 0.35) {
            consecutive = 0;
            continue;
          }
          lastValid = now;
          scores.push(alignment);
          captured = Math.min(baselineMs, captured + delta);
          advance(Math.floor(100 * captured / captureMs));
          if (++consecutive < 3 || captured < baselineMs) continue;
          baseline = {yaw, pitch};
          hint = displayed = liftPrompt;
          setMessage(hint);
          continue;
        }

        // Human reports negative pitch for a raised chin. Measure relative to
        // this person's starting position rather than the phone's angle.
        const lift = baseline.pitch - pitch;
        const straight = Math.abs(yaw - baseline.yaw) < 0.20;
        if (!straight || lift < (hold ? 0.08 : 0.12) || lift > 0.42) {
          hold = undefined;
          hint = lift > 0.42 ? 'Keep your face in view and lift gently.' : liftPrompt;
          continue;
        }
        lastValid = now;
        if (!hold || Math.abs(pitch - hold.pitch) > 0.085 || Math.abs(yaw - hold.yaw) > 0.085) {
          hold = {yaw, pitch, start: now};
          consecutive = 0;
        } else {
          scores.push(alignment);
          captured += delta;
        }
        hint = holdPrompt;
        if (displayed !== hint && highWater <= 20) {
          displayed = hint;
          setMessage(hint);
        }
        const elapsed = now - hold.start;
        advance(Math.min(99, Math.floor(100 * captured / captureMs)));
        if (++consecutive >= 3 && elapsed >= 1000 && captured >= captureMs) {
          const ordered=[...scores].sort((a,b)=>a-b);
          const median=ordered[Math.floor(ordered.length/2)];
          if(ordered.length<16 || median<0.62){review=true;break}
          scan={samples:ordered.length,duration_ms:Math.floor(captured),minimum:ordered[0],median};
          matched = true;
          advance(100);
          setMessage(completePrompt);
          await new Promise(resolve => setTimeout(resolve, 650));
          break;
        }
      }
      if (id !== generation.current) return;
      stop();
      setActive(false);
      if (!matched && (review || lowScores < 4)) {
        setScanState('error');
        setMessage(review ? 'Uncertain match. Review your portrait and try again.'
          : performance.now() >= deadline ? 'Time ran out. Try again and follow the guide.' : hint);
        return;
      }
      const outcome: MatchOutcome = matched ? 'success' : 'face_mismatch';
      if (onResult) await onResult(outcome,scan);
      if (id === generation.current) {
        setScanState(outcome === 'success' ? 'matched' : 'mismatch');
        setMessage(
          outcome === 'success'
            ? 'The faces match.'
            : 'The faces do not match. Try a fresh capture.'
        );
      }
    } catch (error) {
      if (id !== generation.current) return;
      stop();
      setActive(false);
      setScanState('error');
      setMessage(error instanceof ApiError && error.status === 401
        ? 'Your session expired. Sign in again to finish verification.'
        : 'Comparison could not finish. Check the image and retry.');
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }

  async function start() {
    if (!file) return;
    const id = ++generation.current;
    setBusy(true);
    setProgress(0);
    setScanState('scanning');
    setMessage('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      if (id !== generation.current || !camera.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      camera.current.srcObject = media;
      await camera.current.play();
      if (id !== generation.current) return;
      setActive(true);
      void runAutoScan(file, id);
    } catch {
      if (id !== generation.current) return;
      stop();
      setActive(false);
      setBusy(false);
      setScanState('error');
      setMessage('Allow camera access and try again.');
    }
  }

  return (
    <fieldset className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
      <div className="flex items-start gap-2.5">
        <span className="p-2 rounded-lg bg-emerald-100 text-emerald-800 shrink-0">
          <ScanFace size={18} />
        </span>
        <div>
          <legend className="text-sm font-semibold text-slate-900">{t('NID face comparison')}</legend>
          <p className="text-xs text-slate-600 mt-0.5">
            {t('Both pictures stay in this browser. A face match alone cannot establish liveness or validate an official NID record.')}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 portrait-upload">
        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 cursor-pointer shadow-xs">
          <Upload size={15} className="text-emerald-700" />
          <span>{file?.name || pdf?.name || t('NID portrait (JPEG, PNG or PDF, up to 10 MB)')}</span>
          <input
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,application/pdf,.pdf"
            disabled={busy}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.currentTarget.value = '';
              if (!selected) return;
              const isPdf = selected.type === 'application/pdf' || (!selected.type && /[.]pdf$/i.test(selected.name));
              const valid = (isPdf || ['image/jpeg','image/png'].includes(selected.type))
                && selected.size > 0 && selected.size <= MAX_FILE_BYTES;
              if (valid && isPdf) setPdfVersion(v=>v+1);
              setPdf(valid && isPdf ? selected : null);
              setPreviewUrl(valid && !isPdf ? URL.createObjectURL(selected) : null);
              if (valid) void loadHuman().catch(() => undefined);
              setFile(valid && !isPdf ? selected : null);
              setScanState('idle');
              setMessage(valid ? '' : 'Choose a JPEG, PNG or PDF up to 10 MB.');
            }}
          />
        </label>

        {pdf && <PdfPortrait key={pdfVersion} file={pdf}
          onCancel={()=>setPdf(null)} onChoose={image=>{
            setPdf(null);
            setFile(image);
            setPreviewUrl(URL.createObjectURL(image));
          }}/>}
        {previewUrl && (
          <img
            src={previewUrl}
            alt="NID portrait preview"
            className="w-12 h-12 rounded-lg object-cover border border-slate-300 shadow-xs"
          />
        )}
      </div>

      <div className={active ? 'face-scan' : 'hidden'}>
        {active && <div className="face-cue">
          <div role="status" aria-live="polite" aria-atomic="true">
            <FaceGuide prompt={message} />
            {t(message)}
          </div>
          <button
            type="button"
            aria-label={t('Close camera')}
            title={t('Close camera')}
            onClick={() => {
              generation.current++;
              stop();
              setActive(false);
              setBusy(false);
              setScanState('idle');
              setMessage('');
              setProgress(0);
            }}
          >
            <X size={20} />
          </button>
        </div>}
        <div className="face-window">
          <video ref={camera} muted playsInline />
          <svg viewBox="0 0 100 100" role="progressbar" aria-label={t('Face scan progress')}
            aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <circle cx="50" cy="50" r="47" stroke="white" strokeOpacity=".45" />
            <circle className="face-progress" cx="50" cy="50" r="47" pathLength="100"
              strokeDasharray="100" strokeDashoffset={100 - percent} transform="rotate(-90 50 50)" />
          </svg>
          {active && <span className="scan-percent" aria-hidden="true">{percent}%</span>}
        </div>
      </div>

      {!active && scanState!=='matched' && (
        <div className="flex flex-wrap gap-2">
          {file && <p className="text-xs text-slate-600">{t('Allow about 10 seconds. Look ahead, then lift your chin slightly and hold still.')}</p>}
          <button
            type="button"
            disabled={!file || busy}
            onClick={start}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50"
          >
            {scanState === 'mismatch' || scanState === 'error' ? <RotateCcw size={15} /> : <Camera size={15} />}
            {scanState === 'mismatch' || scanState === 'error' ? t('Try again') : t('Open selfie camera')}
          </button>
        </div>
      )}

      {message && scanState==='matched' && <FaceSuccess/>}
      {message && (scanState==='mismatch'||scanState==='error') && (
        <div role="alert" className={`flex items-center gap-3 rounded-xl border p-4 ${scanState==='mismatch'
          ?'border-red-300 bg-red-50 text-red-900':'border-amber-300 bg-amber-50 text-amber-950'}`}>
          {scanState==='mismatch'?<CircleX aria-hidden size={34} className="shrink-0 text-red-700"/>:
            <AlertTriangle aria-hidden size={30} className="shrink-0"/>}
          <div><strong className="block text-base">{t(scanState==='mismatch'?'Face mismatch':'Scan incomplete')}</strong>
            <span className="text-sm">{t(message)}</span></div>
        </div>
      )}

      {message && scanState === 'idle' && (
        <p role="status" aria-live="polite" className="text-xs text-slate-600">
          {t(message)}
        </p>
      )}
    </fieldset>
  );
}
