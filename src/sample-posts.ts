export type Post = {
  id: string
  name: string
  handle: string
  avatar: string
  minutes: number
  body: string
  image?: string
  verified?: boolean
  stats: [number, number, number]
  like?: boolean
  repost?: boolean
  bookmark?: boolean
  via?: string
  isReply?: boolean
}
export type Action = 'like' | 'bookmark' | 'repost'
export const samplePosts: Post[] = [
  {
    id: '1',
    name: '山田 透',
    handle: 'toru_camera',
    avatar: 'face',
    minutes: 2,
    verified: true,
    body: '春の朝、桜の向こうに富士山。\n早起きしてよかった。\n#富士山 #桜',
    image: 'fuji',
    stats: [12, 48, 326],
  },
  {
    id: '2',
    name: 'みずき',
    handle: 'mizuki_dev',
    avatar: 'cat',
    minutes: 5,
    body: 'ずっと気になってた分割キーボードが届いた！\n慣れるまではタイピングの練習が必要そう。⌨️',
    stats: [4, 7, 83],
    like: true,
  },
  {
    id: '3',
    name: 'COFFEE WALK',
    handle: 'coffee_walk',
    via: 'みずき',
    avatar: 'cafe',
    minutes: 8,
    verified: true,
    body: '休日のスタートは、いつものお店で。今日はエチオピアの浅煎りを。☕',
    image: 'cafe',
    stats: [6, 21, 168],
  },
  {
    id: '4',
    name: 'しおり',
    handle: 'shio_day',
    avatar: 'woman',
    minutes: 14,
    body: '近所の図書館で借りた本を読み切った。次は旅のエッセイを探しに行こう。',
    stats: [2, 3, 64],
  },
  {
    id: '5',
    name: 'Riku',
    handle: 'riku_snap',
    avatar: 'pink',
    minutes: 3,
    body: '眠らない街、渋谷。\n#写真部 #東京 #スナップ',
    image: 'alley',
    stats: [8, 26, 241],
  },
  {
    id: '6',
    name: 'Nana | 旅と写真',
    handle: 'nana_trips',
    avatar: 'flower',
    minutes: 9,
    verified: true,
    body: '風が止んで、湖が鏡になった瞬間。\n#写真部 #風景写真',
    image: 'lake',
    stats: [15, 92, 708],
    like: true,
  },
  {
    id: '7',
    name: 'ケント',
    handle: 'ken_lens',
    avatar: 'snow',
    minutes: 15,
    body: '見慣れた風景も、夜になると別世界。\n#写真部 #夜景',
    image: 'tokyo',
    stats: [5, 15, 116],
  },
  {
    id: '8',
    name: 'Aoi',
    handle: 'aoi_film',
    avatar: 'forest',
    minutes: 21,
    body: 'ロードトリップの記録。\n#写真部 #旅',
    image: 'sea',
    stats: [7, 41, 334],
  },
  {
    id: '9',
    name: 'Design Notes',
    handle: 'design_notes_jp',
    avatar: 'design',
    minutes: 35,
    verified: true,
    body: 'デザインシステムの作り方をまとめました。色とタイポグラフィの基本から、チームでの運用まで。',
    image: 'design',
    stats: [16, 128, 872],
    bookmark: true,
  },
  {
    id: '10',
    name: '高橋 ユウ',
    handle: 'yuu_work',
    avatar: 'person',
    minutes: 58,
    body: 'デスク周りをすっきりさせるためにやめたこと。\n\n・使わない機材を置きっぱなしにする\n・ケーブルを机の上で束ねる\n・収納を増やす',
    stats: [9, 54, 423],
    bookmark: true,
  },
  {
    id: '11',
    name: '暮らしの記録',
    handle: 'kurashi_log',
    avatar: 'sky',
    minutes: 128,
    body: '光がたっぷり入る、窓際のワークスペース。\n#デスクツアー',
    image: 'desk',
    stats: [5, 12, 142],
    bookmark: true,
  },
  {
    id: '12',
    name: '旅する手帳',
    handle: 'tabi_note',
    avatar: 'shiba',
    minutes: 180,
    body: '山小屋から歩いて、雲の上へ。\n#写真部 #登山',
    image: 'aurora',
    stats: [2, 15, 78],
    bookmark: true,
  },
  {
    id: '13',
    isReply: true,
    name: 'さくら',
    handle: 'sakura_io',
    avatar: 'woman',
    minutes: 6,
    body: '@haru_note この色合い、すごく好きです！どんなカメラで撮っていますか？',
    stats: [1, 0, 7],
  },
  {
    id: '14',
    isReply: true,
    name: 'ゆき',
    handle: 'yuki_pic',
    avatar: 'shiba',
    minutes: 41,
    body: '@haru_note 今度の撮影会、私も参加したいです！',
    stats: [0, 0, 2],
  },
]
