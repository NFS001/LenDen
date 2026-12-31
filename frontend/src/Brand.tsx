function LenDenMark() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="mr-2 shrink-0"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="32" height="32" rx="10" fill="#194b38" />
      <path
        d="M10.5 14.5H23.5M23.5 14.5L20 11M23.5 14.5L20 18"
        stroke="#fffae8"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25.5 21.5H12.5M12.5 21.5L16 18M12.5 21.5L16 25"
        stroke="#df782e"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Brand(){
  return <><LenDenMark />LenDen<span className="brand-dot">.</span></>
}
