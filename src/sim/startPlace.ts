import type { GetStorage } from '../i18n/language';
import { dropAbility, type Abilities } from './ability';
import type { CameraState } from './camera';
import { createCamera } from './camera';
import { createWhale } from './flight';
import type { Terrain } from './terrain';
import { createSeaMoves } from './seaGestures';
import { findSeaStart, findStart, placeAt, type Start } from './terrainStart';
import type { WaterStage } from './waterStage';
import type { World } from './world';

export const START_PLACES = ['sky', 'sea'] as const;
export type StartPlace = (typeof START_PLACES)[number];

const KEY = 'whales.startPlace';

export function createStartControl(storage: GetStorage, terrain: Terrain) {
  const found = new Map<StartPlace, Start>();
  const startOf = (place: StartPlace) => {
    let start = found.get(place);
    if (!start) {
      start = (place === 'sea' ? findSeaStart(terrain) : null) ?? findStart(terrain);
      found.set(place, start);
    }
    return start;
  };
  let place: StartPlace = 'sky';
  try {
    const saved = storage().getItem(KEY);
    place = START_PLACES.find((p) => p === saved) ?? 'sky';
  } catch {}
  /** 最後に移った (か、移るつもりの無い) 場所 */
  let arrived = place;
  let pending = false;

  return {
    get place() {
      return place;
    },
    start: () => startOf(place),
    choose(next: StartPlace) {
      place = next;
      try {
        storage().setItem(KEY, place);
      } catch {}
    },
    /** 泳いで着いた場所を、選んでいる場所として示す。次に開いたときの場所は変えない */
    visit(current: StartPlace) {
      if (!pending) place = arrived = current;
    },
    /** 選んだ場所へ移ると決める。移るのは次の take */
    settle() {
      pending = place !== arrived;
    },
    /** 移る先。裂け目が開いている間は、クジラがくぐり終えるまで待つ */
    take(busy: boolean): Start | null {
      if (!pending || busy) return null;
      pending = false;
      arrived = place;
      return startOf(place);
    },
  };
}

/** 泳いでいる途中で、別の場所へ移る */
export function relocate(world: World, camera: CameraState, water: WaterStage, abilities: Abilities, start: Start) {
  const { bodyLength, swimPhase, tempo } = world.whale;
  Object.assign(world.whale, createWhale(), { bodyLength, swimPhase, tempo });
  placeAt(world, start);
  // 仕草や特技は始めた場所の座標を覚えていて、残すと前の場所へ引き戻される
  water.moves = createSeaMoves();
  dropAbility(abilities, world);
  const { distance, targetDistance, scale } = camera;
  Object.assign(camera, createCamera(world.whale, scale), { distance, targetDistance });
  // 前の高さを覚えていると、水面を横切ったことになって音としぶきが出る
  water.fx.tracks.clear();
}
