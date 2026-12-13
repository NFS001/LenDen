import { PdfPortrait } from './PdfPortrait';
import { useEffect, useRef, useState } from 'react';
import type { Config, Human } from '@vladmandic/human';
import { Camera, CheckCircle2, AlertTriangle, Upload, X, RotateCcw, ScanFace, ArrowRight, ArrowLeft, ArrowUp, ArrowDown, Scan } from 'lucide-react';
import { useLocale } from '../locale';

type MatchOutcome = 'success' | 'face_mismatch';
type ScanState = 'idle' | 'scanning' | 'matched' | 'mismatch' | 'error';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_SCAN_MS = 45000;
const SCAN_INTERVAL_MS = 80;
const MATCH_THRESHOLD = 0.5;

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

// Human measures the unmirrored camera frame. Positive yaw points to
// the user's right in the mirrored preview, positive pitch points down.
const movements = [
  {prompt: 'Turn slightly to your right.', Icon: ArrowRight, reached: (x: number, y: number) => x >= 0.16 && Math.abs(y) < 0.16},
  {prompt: 'Turn slightly to your left.', Icon: ArrowLeft, reached: (x: number, y: number) => x <= -0.16 && Math.abs(y) < 0.16},
  {prompt: 'Lift your chin slightly.', Icon: ArrowUp, reached: (x: number, y: number) => y <= -0.14 && Math.abs(x) < 0.16},
  {prompt: 'Lower your chin slightly.', Icon: ArrowDown, reached: (x: number, y: number) => y >= 0.14 && Math.abs(x) < 0.16},
];
const centerPrompt = 'Look straight ahead again.';
const initialPrompt = 'Center your face and look straight ahead.';
const totalChecks = 1 + movements.length * 2;
const stableFrames = 2;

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

export function NidComparison({ onResult }: { onResult?: (outcome: MatchOutcome) => Promise<void> }) {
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
  const Cue = movements.find(m => m.prompt === message)?.Icon ?? Scan;
  const percent = Math.round(100 * progress / totalChecks);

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
    setMessage('Checking the sample portrait…');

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
      if (docFaces.length !== 1 || !docEmbedding?.length) {
        stop();
        setActive(false);
        setScanState('error');
        setMessage('Choose a clear crop showing one NID portrait.');
        return;
      }

      const deadline = performance.now() + MAX_SCAN_MS;
      let baseline: {yaw: number; pitch: number} | undefined;
      let step = 0;
      let waitingForCenter = false;
      let consecutive = 0;
      let lowScores = 0;
      let review = false;
      let matched = false;
      let hint = initialPrompt;
      while (performance.now() < deadline) {
        if (id !== generation.current || !video.srcObject) return;
        setMessage(hint);
        await new Promise(resolve => setTimeout(resolve, SCAN_INTERVAL_MS));
        if (id !== generation.current) return;
        if (!video.videoWidth || !video.videoHeight) continue;
        const selfie = frame(video, video.videoWidth, video.videoHeight);
        const detection = await human.detect(selfie);
        if (id !== generation.current) return;
        const face = detection.face[0];
        if (detection.face.length > 1) {
          hint = 'Multiple faces detected. Keep only yourself in view.';
          break;
        }
        if (!face?.embedding?.length || face.mesh.length < 468 || !face.rotation) {
          consecutive = lowScores = 0;
          hint = initialPrompt;
          continue;
        }
        const [x, y, w, h] = face.boxRaw;
        if (w < 0.18 || h < 0.2 || Math.abs(x + w/2 - 0.5) > 0.25 || Math.abs(y + h/2 - 0.5) > 0.25) {
          consecutive = lowScores = 0;
          hint = 'Move closer and center your face.';
          continue;
        }
        const light = brightness(selfie, face.box);
        if (light < 42 || light > 235) {
          consecutive = lowScores = 0;
          hint = 'Use even light on your face.';
          continue;
        }
        const {yaw, pitch} = face.rotation.angle;
        const score = human.match.similarity(docEmbedding, face.embedding);
        if (![score, yaw, pitch].every(Number.isFinite)) {
          consecutive = lowScores = 0;
          hint = initialPrompt;
          continue;
        }
        if (score < MATCH_THRESHOLD) {
          consecutive = 0;
          if (baseline || score >= 0.45) {
            review = true;
            hint = baseline ? 'Face the camera and turn more gently.' : 'Uncertain match. Review your portrait and try again.';
            lowScores = 0;
          } else if (++lowScores >= 4) break;
          continue;
        }
        review = false;
        lowScores = 0;
        if (!baseline) {
          hint = initialPrompt;
          if (Math.abs(yaw) > 0.25 || Math.abs(pitch) > 0.35) {
            consecutive = 0;
            continue;
          }
          if (++consecutive < stableFrames) continue;
          baseline = {yaw, pitch};
          consecutive = 0;
          setProgress(1);
          hint = movements[0].prompt;
          continue;
        }

        const dx = yaw - baseline.yaw;
        const dy = pitch - baseline.pitch;
        const movement = movements[step];
        hint = waitingForCenter ? centerPrompt : movement.prompt;
        const reached = waitingForCenter
          ? Math.abs(dx) < 0.095 && Math.abs(dy) < 0.095
          : movement.reached(dx, dy);
        consecutive = reached ? consecutive + 1 : 0;
        if (consecutive < stableFrames) continue;
        consecutive = 0;
        if (waitingForCenter) step++;
        waitingForCenter = !waitingForCenter;
        setProgress(1 + step * 2 + Number(waitingForCenter));
        if (step === movements.length) {
          matched = true;
          setMessage('Movement check complete.');
          // Let the ring finish before the verification panel changes.
          await new Promise(resolve => setTimeout(resolve, 400));
          break;
        }
        hint = waitingForCenter ? centerPrompt : movements[step].prompt;
      }
      if (id !== generation.current) return;
      stop();
      setActive(false);
      if (!matched && (review || lowScores < 4)) {
        setScanState('error');
        setMessage(review ? 'Uncertain match. Review your portrait and try again.'
          : performance.now() >= deadline ? 'Time ran out. Try again and follow the arrows.' : hint);
        return;
      }
      const outcome: MatchOutcome = matched ? 'success' : 'face_mismatch';
      if (onResult) await onResult(outcome);
      if (id === generation.current) {
        setScanState(outcome === 'success' ? 'matched' : 'mismatch');
        setMessage(
          outcome === 'success'
            ? 'Demo comparison: the faces match.'
            : 'Demo comparison: the faces do not match. Try a fresh capture.'
        );
      }
    } catch {
      if (id !== generation.current) return;
      stop();
      setActive(false);
      if (id === generation.current) {
        setScanState('error');
        setMessage('Comparison could not finish. Check the image and retry.');
      }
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
          <legend className="text-sm font-semibold text-slate-900">{t('Demo NID face comparison')}</legend>
          <p className="text-xs text-slate-600 mt-0.5">
            {t('Use a sample portrait. Both pictures stay in this browser. This demo cannot confirm liveness or an official NID record.')}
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
            <Cue size={22} aria-hidden="true" />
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
        </div>
      </div>

      {!active && (
        <div className="flex flex-wrap gap-2">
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

      {message && scanState === 'matched' && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-medium"
        >
          <CheckCircle2 size={18} className="text-emerald-700 shrink-0" />
          <span>{t(message)}</span>
        </div>
      )}

      {message && (scanState === 'mismatch' || scanState === 'error') && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={18} className="text-amber-700 shrink-0" />
            <span>{t(message)}</span>
          </span>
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
