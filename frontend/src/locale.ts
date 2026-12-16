import { createContext, useContext } from "react";
export type Language = "bn" | "en";
export type Translate = (label: string, ...values: unknown[]) => string;
export const Locale = createContext<{
  lang: Language;
  toggle: () => void;
  t: Translate;
}>({ lang: "bn", toggle: () => {}, t: (label) => label });

export const useLocale = () => useContext(Locale);
