import {useEffect, useState} from 'react'
import type {Language} from './locale'

export function useLanguage(){
  const [lang,setLang]=useState<Language>(()=>{
    try { return localStorage.getItem('lenden_language')==='en'?'en':'bn' }
    catch { return 'bn' }
  })
  useEffect(()=>{
    document.documentElement.lang=lang
    try { localStorage.setItem('lenden_language',lang) }
    catch { /* Keep this page usable when browser storage is disabled. */ }
  },[lang])
  return {lang,toggle:()=>setLang(value=>value==='bn'?'en':'bn')}
}
