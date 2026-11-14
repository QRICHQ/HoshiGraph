import { Howl, Howler } from 'howler'
import type { AudioBackend } from './audio'

export function createHowlerBackend(): AudioBackend {
  return {
    unlock() {
      if (Howler.ctx?.state === 'suspended') void Howler.ctx.resume().catch(() => {})
    },
    create(url) {
      const howl = new Howl({ src: [url] })
      return {
        play() {
          howl.play()
        },
        volume(value) {
          howl.volume(value)
        },
        loop(value) {
          howl.loop(value)
        },
        fade(from, to, ms, done) {
          if (done) howl.once('fade', done)
          howl.fade(from, to, ms)
        },
        dispose() {
          howl.unload()
        },
        ended(done) {
          howl.once('end', done)
        },
      }
    },
  }
}
