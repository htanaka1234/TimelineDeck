// Deterministic timelines. The same source, position and server start always
// produce the same post, so both apps lay out and refresh identical content.
const twitterEpoch = 1288834974657n
export const snowflake = (time, sequence = 0) =>
  String(((BigInt(Math.floor(time)) - twitterEpoch) << 22n) | BigInt(sequence & 0x3fffff))

function random(seed) {
  let state = 2166136261
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const sentences = [
  '朝の散歩で見つけた路地の花がきれいでした。',
  '新しいキーボードを試しています。打鍵感が思ったより軽い。',
  '今日の作業はここまで。続きは明日にします。',
  '駅前のパン屋さん、夕方には売り切れてしまうので早めがおすすめです。',
  '次の週末は天気がよさそうなので、久しぶりに自転車で遠出する予定。',
  'ビルド時間を半分にできました。原因は不要な依存関係でした。',
  '読みかけの本をようやく読み終えた。後半の展開が見事だった。',
  'The new release is out. Thanks to everyone who reported issues.',
  'Coffee first, then the backlog.',
  'Notes from today: measure before you optimize, and keep the baseline.',
]
const tags = ['写真部', '開発メモ', 'ねこ', 'WebPerf', '散歩']
const shapes = [
  [1200, 800],
  [900, 1200],
  [1280, 720],
  [1000, 1000],
]
const pick = (next, list) => list[Math.floor(next() * list.length)]

export const users = Array.from({ length: 48 }, (_, i) => ({
  id: String(1000001 + i),
  handle: 'bench_user' + (i + 1),
  name: i % 3 ? '試験ユーザー ' + (i + 1) : 'Bench User ' + (i + 1),
  verified: i % 4 === 0,
}))

function compose(next) {
  const text = Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(next, sentences)).join('\n')
  return next() < 0.25 ? text + ' #' + pick(next, tags) : text
}

export function post(source, index, time) {
  const next = random(source + '/' + index)
  // Leave room for the wrapper of a repost and for a quoted post beside each post.
  const sequence = (Math.floor(random(source)() * 0x3ffff) << 2) & 0x3fffff
  const kind = next()
  const result = {
    id: snowflake(time, sequence),
    time,
    user: pick(next, users),
    text: compose(next),
    media: [],
    likes: Math.floor(next() ** 4 * 20000),
    reposts: Math.floor(next() ** 4 * 4000),
    replies: Math.floor(next() ** 4 * 500),
    views: Math.floor(next() ** 3 * 900000),
  }
  if (kind < 0.4) {
    const count = kind < 0.28 ? 1 : 2 + Math.floor(next() * 3)
    for (let i = 0; i < count; i++) {
      const [width, height] = pick(next, shapes)
      result.media.push({
        id: snowflake(time - 1000, sequence + i),
        key: `${source}-${index}-${i}`,
        width,
        height,
      })
    }
  } else if (kind < 0.52) {
    result.quoted = {
      ...result,
      id: snowflake(time - 7200000, sequence + 1),
      time: time - 7200000,
      user: pick(next, users),
      text: compose(next),
    }
  } else if (kind < 0.64) {
    const by = pick(next, users)
    return {
      ...result,
      user: by,
      reposted: { ...result, id: snowflake(time - 3600000, sequence + 2), time: time - 3600000 },
    }
  }
  return result
}

// Posts exist on both sides of the server start. New ones become visible as
// time passes, at a fixed interval, without any random arrival.
export class Timeline {
  constructor(source, start, interval) {
    Object.assign(this, { source, start, interval })
  }
  newest(now) {
    return Math.floor((now - this.start) / this.interval)
  }
  at(index) {
    return post(this.source, index, this.start + index * this.interval)
  }
  indexOf(id) {
    const time = Number((BigInt(id) >> 22n) + twitterEpoch)
    return Math.round((time - this.start) / this.interval)
  }
  latest(now, count) {
    const newest = this.newest(now)
    return Array.from({ length: count }, (_, i) => this.at(newest - i))
  }
  after(id, now, limit = 40) {
    const newest = this.newest(now)
    const count = Math.min(limit, Math.max(0, newest - this.indexOf(id)))
    return Array.from({ length: count }, (_, i) => this.at(newest - i))
  }
  before(id, count) {
    const index = this.indexOf(id)
    return Array.from({ length: count }, (_, i) => this.at(index - 1 - i))
  }
}
