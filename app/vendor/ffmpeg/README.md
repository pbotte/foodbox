# ffmpeg.wasm (Wrapper)

Unveränderte Kopie von `@ffmpeg/ffmpeg@0.12.15` (`dist/esm`), MIT-Lizenz,
https://github.com/ffmpegwasm/ffmpeg.wasm

Liegt hier, damit der Web-Worker vom eigenen Server kommt (Browser erlauben keine
Worker von fremden Domains). Der eigentliche ffmpeg-Kern (`@ffmpeg/core@0.12.10`,
ca. 31 MB) wird beim ersten Export von unpkg.com geladen und im Browser gecacht –
siehe `FFMPEG_CORE` in `video.js`.
