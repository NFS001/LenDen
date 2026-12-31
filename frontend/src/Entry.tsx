import {lazy, Suspense} from 'react'
import Landing from './Landing'

// Only account pages need the dashboard modules and translation dictionary.
const Account = lazy(async () => {
  const [{default:App},{LocaleProvider}] = await Promise.all([import('./App'),import('./LocaleProvider')])
  return {default:()=> <LocaleProvider><App /></LocaleProvider>}
})

function isVisitor(){
  if(location.pathname !== '/')return false
  try { return !localStorage.getItem('lenden_token') }
  catch { return true }
}

export function Entry(){
  return isVisitor() ? <Landing /> : <Suspense fallback={<main role="status">LenDen…</main>}><Account /></Suspense>
}
