import {
  useEffect,
  useState,
  type ReactNode,
} from "react";
import bangla from "./bangla.json";

const labels: Record<string, string> = bangla;
import { Locale, type Translate, type Language } from "./locale";
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Language>(() =>
    localStorage.getItem("lenden_language") === "en" ? "en" : "bn",
  );
  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem("lenden_language", lang);
  }, [lang]);
  const t: Translate = (label, ...values) => {
    if (!label) return "";
    const format = (lang === "bn" ? (labels[label] ?? label) : label)
      .replace(/Demo account: trading enabled/g,'Trading enabled')
      .replace(/Demo access is separate from the verification checks below./g,'Check your verification progress below.')
      .replace(/This demo cannot/g,'This check cannot')
      .replace(/\bdemo\b[ ·:]*/gi,'').replace(/ডেমোতে |ডেমো ?/g,'').trimStart();
    let index = 0;
    return values.length
      ? format.replace(/\{\}/g, () => String(values[index++]))
      : format;
  };
  return (
    <Locale.Provider
      value={{
        lang,
        t,
        toggle: () => setLang((value) => (value === "bn" ? "en" : "bn")),
      }}
    >
      {children}
    </Locale.Provider>
  );
}
