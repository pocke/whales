/** 普段のフレームからの延び (ミリ秒) がこれ以下なら、泳ぎに気づく引っ掛かりとみなさない */
const STRETCH = 8;
/** 1 回でもこれだけ延びたら止める。60fps で 2 コマ落ちる長さ */
const FREEZE = 30;
/** 延びた回がこの範囲に 2 回あれば止める */
const RECENT = 10;
const USUAL_FRAMES = 4;
/** 泳いでいる間の、作業と作業の間隔 (ミリ秒)。延びない回が続くと次の値へ詰め、延びたら最初へ戻す */
const GAPS = [500, 250, 100, 0];
const EVEN_STEPS = 3;
/** 別のプロセスでの作業は、頼んだ数フレーム後に画面を止める */
const TRAILING_FRAMES = 3;

/** ページの表示と非表示が替わった回数 */
function hideCounter() {
  let count = 0;
  globalThis.document?.addEventListener('visibilitychange', () => count++);
  return () => count;
}

/** 泳いでいる間に、ほかの画風の用意を続けてよいかを、掛かった時間を見て決める */
export function createPrewarmPace(frame: () => Promise<number> = () => new Promise(requestAnimationFrame), hides = hideCounter()) {
  /** 直近の回が延びたかどうか */
  const stretched: boolean[] = [];
  let good = 0;
  /** 今の間隔になってから、延びなかった回 */
  let even = 0;
  let level = 0;
  let halted = false;
  let finished = -Infinity;
  return {
    /** 泳いでいる間は進めない */
    get halted() {
      return halted;
    },
    /** 間隔を詰めた段数 */
    get level() {
      return level;
    },
    /** 延びない環境だと 2 回確かめた */
    get trusted() {
      return good >= 2 && !halted;
    },
    /**
     * 前の作業から間が空いて、フレームが揃っているのを待ってから、work を実行して、その間のフレームの延びを調べる。
     * 終わったときに counts が false なら判定しない。待つ間に proceed が false になったら、work を呼ばずに false を返す
     */
    async measure(work: () => Promise<unknown>, counts: () => boolean, proceed: () => boolean = () => true) {
      let last = await frame();
      const next = async () => {
        const now = await frame();
        const interval = now - last;
        last = now;
        return interval;
      };
      const recent: number[] = [];
      let usual = 0;
      for (;;) {
        recent.push(await next());
        if (!proceed()) return false;
        if (recent.length > USUAL_FRAMES) recent.shift();
        if (recent.length < USUAL_FRAMES || last - finished < GAPS[level]!) continue;
        const sorted = [...recent].sort((a, b) => a - b);
        // 半分が長い場合に、長い方を普段とみなさない
        usual = sorted[USUAL_FRAMES / 2 - 1]!;
        if (sorted.at(-1)! - usual <= STRETCH) break;
      }
      const hidden = hides();
      let done = false;
      let failure: { error: unknown } | null = null;
      work().then(
        () => (done = true),
        (error: unknown) => {
          failure = { error };
          done = true;
        },
      );
      let longest = 0;
      for (let trailing = TRAILING_FRAMES; !done || trailing > 0; trailing -= done ? 1 : 0) {
        longest = Math.max(longest, await next());
      }
      finished = last;
      if (failure) throw (failure as { error: unknown }).error;
      // 非表示の間はフレームが止まるので、延びに数えない
      if (!counts() || hides() !== hidden) return true;
      const stretch = longest - usual;
      stretched.push(stretch > STRETCH);
      if (stretched.length > RECENT) stretched.shift();
      if (stretch > STRETCH) level = even = 0;
      else {
        good++;
        if (++even >= EVEN_STEPS && level < GAPS.length - 1) {
          level++;
          even = 0;
        }
      }
      if (stretch > FREEZE || stretched.filter(Boolean).length >= 2) halted = true;
      return true;
    },
  };
}
