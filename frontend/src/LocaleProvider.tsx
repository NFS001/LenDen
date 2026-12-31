import {
  type ReactNode,
} from "react";
import {useLanguage} from "./useLanguage";
import bangla from "./bangla.json";

const labels: Record<string, string> = bangla;
import { Locale, type Translate } from "./locale";
export function LocaleProvider({ children }: { children: ReactNode }) {
  const {lang,toggle} = useLanguage();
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
        toggle,
      }}
    >
      {children}
    </Locale.Provider>
  );
}
