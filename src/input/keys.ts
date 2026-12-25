import type { Controls } from '../sim/flight';

const BINDINGS: Record<keyof Controls, readonly string[]> = {
  accelerate: ['KeyW'],
  decelerate: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  up: ['Space'],
  down: ['ShiftLeft', 'ShiftRight'],
};

export class KeyState {
  private readonly pressed = new Set<string>();

  press(code: string): void {
    this.pressed.add(code);
  }

  release(code: string): void {
    this.pressed.delete(code);
  }

  clear(): void {
    this.pressed.clear();
  }

  controls(): Controls {
    const held = (name: keyof Controls) => BINDINGS[name].some((code) => this.pressed.has(code));
    return {
      accelerate: held('accelerate'),
      decelerate: held('decelerate'),
      left: held('left'),
      right: held('right'),
      up: held('up'),
      down: held('down'),
    };
  }
}
