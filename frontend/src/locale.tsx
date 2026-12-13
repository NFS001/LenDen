import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import bangla from "./bangla.json";

const labels: Record<string, string> = bangla;
type Language = "bn" | "en";
type Translate = (label: string, ...values: unknown[]) => string;
const Locale = createContext<{
  lang: Language;
  toggle: () => void;
  t: Translate;
}>({ lang: "bn", toggle: () => {}, t: (label) => label });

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
    const format = lang === "bn" ? (labels[label] ?? label) : label;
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

export const useLocale = () => useContext(Locale);
