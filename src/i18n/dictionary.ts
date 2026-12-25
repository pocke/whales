import type { Language } from './language';

const ja = {
  pageTitle: 'whales — 空を泳ぐクジラ',
  tagline: 'クジラになって、空をゆったり泳ごう。',
  start: '泳ぐ',
  loading: 'クジラを呼んでいます…',
  meshError: 'クジラを作れませんでした。ページを読み込み直してください。',
  webglError: 'このブラウザでは 3D 描画 (WebGL 2) を使えません。',
  menu: 'ひとやすみ',
  resume: '再開',
  toTitle: 'タイトルへ',
  lockFailed: 'マウスを固定できませんでした。少し待ってからもう一度「再開」を押すか、固定せずに泳いでください。',
  playUnlocked: '固定せずに泳ぐ',
  controls: '操作',
  language: '言語 / Language',
  speed: '加速 / 減速',
  turn: '左右に旋回',
  mouseKey: 'マウス',
  look: '向きを変える',
  lift: '上昇 / 下降',
  wheelKey: 'ホイール',
  zoom: 'カメラの距離',
  rightDragKey: '右ドラッグ',
  freeLook: '進路を変えずに見回す',
  pause: 'メニュー',
};

export type MessageKey = keyof typeof ja;

const en: Record<MessageKey, string> = {
  pageTitle: 'whales — swim the sky',
  tagline: 'Become a whale and drift through the sky.',
  start: 'Swim',
  loading: 'Calling the whale…',
  meshError: 'Could not build the whale. Please reload the page.',
  webglError: 'This browser cannot draw 3D graphics (WebGL 2).',
  menu: 'Taking a rest',
  resume: 'Resume',
  toTitle: 'Back to title',
  lockFailed: 'Could not lock the mouse. Wait a moment and press Resume again, or swim without locking it.',
  playUnlocked: 'Swim unlocked',
  controls: 'Controls',
  language: 'Language / 言語',
  speed: 'Speed up / slow down',
  turn: 'Turn left / right',
  mouseKey: 'Mouse',
  look: 'Steer',
  lift: 'Rise / sink',
  wheelKey: 'Wheel',
  zoom: 'Camera distance',
  rightDragKey: 'Right drag',
  freeLook: 'Look around without steering',
  pause: 'Menu',
};

export const DICTIONARY: Record<Language, Record<MessageKey, string>> = { ja, en };
