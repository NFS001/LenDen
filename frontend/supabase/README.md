# LenDen Storage

The CLI generated config.jsonc. Only the two buckets are used. Avoid pushing unrelated project defaults.

1. Keep existing storage active. Configure SUPABASE_SECRET_KEY privately in backend/.env and in Vercel server settings.
2. From backend, run python -m scripts.storage_copy to validate local files. Add --apply to create or check the public bucket and copy raster assets. SVG and CSS assets stay bundled.
3. With approval for sensitive data transfer, run python -m scripts.storage_copy --apply --private using the verified lenden_web production connection. Pause uploads during final sync. Each apply probes anonymous access with a temporary image and verifies every copy byte for byte. Matching paths are overwritten. No Neon rows are changed.
4. After verification, set DOCUMENT_STORAGE_BACKEND=supabase on the server and VITE_SUPABASE_ASSETS=true at build time. Redeploy. Check owner, admin and unrelated user access. Public images retry local paths on failure.
5. Before reverting after new uploads, copy new documents back and restore photo references to bytes for older versions. Keep the server key while references exist. Removed photos can leave unreferenced objects pending retention review.
