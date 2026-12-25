import type { Sound } from '../sim/chorus';
import type { Vec3 } from '../sim/flight';
import type { GameAudio, SoundHandle } from './audio';

/** 溜まった声を鳴らし、鳴いている間は音源をクジラに付いていかせる */
export function createRelay({ playCall }: Pick<GameAudio, 'playCall'>) {
  let voices: { handle: SoundHandle; follow: Vec3; left: number }[] = [];
  const relay = (sounds: Sound[], dt: number) => {
    voices = voices.filter((voice) => (voice.left -= dt) > 0);
    for (const { handle, follow } of voices) handle.setPosition(follow);
    for (const { species, kind, position, seed, variation, follow } of sounds) {
      const handle = playCall(species, kind, { position, seed, variation });
      if (handle && follow) voices.push({ handle, follow, left: handle.duration });
    }
    sounds.length = 0;
  };
  return Object.assign(relay, {
    silence(gone: Vec3) {
      voices = voices.filter(({ handle, follow }) => {
        if (follow !== gone) return true;
        handle.stop();
        return false;
      });
    },
  });
}
