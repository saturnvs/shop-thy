Put your logo animation / background loop here, then edit src/brand.ts:

  logo: { src: '/brand/logo.webm' }
  backgroundVideo: '/brand/background.mp4'

Logo formats that work everywhere: .webm, .mp4, .gif, .webp, .apng, .png, .svg
(Lottie .json is not supported without adding the lottie-web package: export it to .webm/.gif instead.)
Transparent video: .webm (VP9 alpha) works on Android/desktop; on iPhone use an HEVC-with-alpha .mov/.mp4 or a .webp/.apng.
