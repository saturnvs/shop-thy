/* Branding you can change without touching any component.
   Put your files in frontend/public/ (served from the site root), then reference them below. */

export interface CustomTrack { id: string; name: string; src: string }

export const BRAND = {
  /** Your animated logo (header). `null` = the built-in animated text logo.
      Video: .webm / .mp4 (looped, muted).  Image: .gif / .webp / .apng / .png / .svg.
      Example: { src: '/brand/logo.webm' } */
  logo: { src: '/brand/logo.mp4', poster: '/brand/logo-poster.webp' } as { src: string; poster?: string } | null,

  /** A still image behind the whole app. It drifts slowly in a loop and stars twinkle on top.
      Example: '/brand/cosmic-chrome.webp'.  Set to null to use only the built-in animated background. */
  backgroundImage: '/brand/cosmic-chrome.webp' as string | null,
  backgroundImageOpacity: 0.95,

  /** A looping video behind the whole app (muted). `null` = the built-in animated background.
      Example: '/brand/background.mp4'  (keep it small: 720p, under ~4 MB, 6-12 s loop) */
  backgroundVideo: null as string | null,
  backgroundVideoOpacity: 0.45,

  /** Your own songs (mp3 / ogg / m4a placed in public/audio). They appear next to the built-in tracks.
      Example: [{ id: 'mytrack', name: 'My Track', src: '/audio/mytrack.mp3' }] */
  tracks: [] as CustomTrack[],
}
