import {
  BadgeCheck,
  Bookmark,
  Download,
  Ellipsis,
  Heart,
  History,
  Maximize2,
  MessageCircle,
  Repeat2,
  Upload,
  UserRoundPlus,
  X,
} from 'lucide-react'
import { type Column, demo, priorQuery, selectedPostText } from './model'
import { IconButton, Modal, useText } from './controls'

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
    name: 'さくら',
    handle: 'sakura_io',
    avatar: 'woman',
    minutes: 6,
    body: '@haru_note この色合い、すごく好きです！どんなカメラで撮っていますか？',
    stats: [1, 0, 7],
  },
  {
    id: '14',
    name: 'ゆき',
    handle: 'yuki_pic',
    avatar: 'shiba',
    minutes: 41,
    body: '@haru_note 今度の撮影会、私も参加したいです！',
    stats: [0, 0, 2],
  },
]
const demoTime = Math.floor(Date.now() / 1000)
const postTime = (p: Post) => demoTime - p.minutes * 60

export function getPosts(column: Pick<Column, 'kind' | 'url'>, posts: Post[]) {
  const u = new URL(column.url)
  switch (column.kind) {
    case 'search': {
      const q = (u.searchParams.get('q') || '').toLowerCase().replace(/^from:/, '')
      const prior = q.match(/^(\w+) include:nativeretweets until_time:(\d+)$/)
      if (prior) return posts.filter((p) => p.handle.toLowerCase() === prior[1] && postTime(p) < +prior[2])
      return posts.filter((p) => (p.body + p.name + '@' + p.handle).toLowerCase().includes(q))
    }
    case 'bookmarks':
      return posts.filter((p) => p.bookmark)
    case 'likes':
      return posts.filter((p) => p.like)
    case 'mentions':
      return posts.filter((p) => p.body.includes('@' + demo.handle))
    case 'profile':
      return posts.filter((p) => p.handle === u.pathname.slice(1))
    case 'media':
      return posts.filter((p) => p.image)
    case 'url':
    case 'scheduled':
    case 'messages':
    case 'communities':
      return []
    case 'explore':
      return [...posts].sort((a, b) => b.stats[2] - a.stats[2])
    case 'lists':
      return posts.filter((p) => p.verified)
    default:
      return posts.filter((p) => !['13', '14'].includes(p.id))
  }
}
const imageUrl = (src: string) => (src.startsWith('blob:') ? src : 'assets/' + src + '.jpg')

export function Picture({ src }: { src: string }) {
  if (src === 'design')
    return (
      <div className="art">
        <i />
        <i />
        <i />
        <i />
        <div>
          Design
          <br />
          Systems<span>.</span>
        </div>
      </div>
    )
  return <img src={imageUrl(src)} alt="" />
}
export function Avatar({ name }: { name: string }) {
  return name === 'design' ? (
    <div className="design avatar">
      D<span>.</span>
    </div>
  ) : (
    <img className="avatar" alt="" src={'assets/' + name + '.jpg'} />
  )
}
export type Interact = {
  widePostText: boolean
  overlay: boolean
  prior?: (q: string) => void
  react: (p: Post, a: Action) => void
  reply: (p: Post) => void
  zoom: (url: string) => void
  detail: (p: Post) => void
  search: (q: string) => void
  copy: (p: Post) => void
}
function Tweet({ p, actions, selected }: { p: Post; actions: Interact; selected?: boolean }) {
  const t = useText()
  function menu(e: React.MouseEvent) {
    e.stopPropagation()
    e.preventDefault()
    if (
      e.type === 'contextmenu' &&
      e.target instanceof Element &&
      e.target.closest('.post-picture,.avatar,.post-actions,button:not(.inline)')
    )
      return
    const text = selectedPostText(e.currentTarget.closest('article')!)
    window.deck.postMenu(text || p.body, text ? '' : p.handle)
  }
  return (
    <article
      className={'post ' + (selected ? 'selected' : '')}
      data-post={p.id}
      onContextMenu={menu}
      onClick={(e) => {
        if (!selectedPostText(e.currentTarget)) actions.detail(p)
      }}
    >
      <Avatar name={p.avatar} />
      <div className="post-content">
        <div className="byline">
          <b>{p.name}</b>
          {p.verified && <BadgeCheck aria-label={t('認証済み', 'Verified')} className="verified" size={16} />}
          <span className="handle">@{p.handle}</span>
          <span className="when">
            ·{' '}
            {p.minutes > 59
              ? Math.floor(p.minutes / 60) + t('時間', 'h')
              : p.minutes
                ? p.minutes + t('分', 'm')
                : t('今', 'now')}
          </span>
          {actions.prior && (
            <IconButton
              className="demo-prior"
              icon={History}
              size={15}
              label={t('直前のポスト・リポストを検索', 'Find preceding posts and reposts')}
              onClick={(e) => {
                e.stopPropagation()
                actions.prior?.(priorQuery(p.handle, postTime(p)))
              }}
            />
          )}
          <IconButton
            className="more"
            icon={Ellipsis}
            size={17}
            label={t('その他', 'More')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={menu}
          />
        </div>
        <div className={actions.widePostText ? 'text wide' : 'text'}>
          {p.body.split(/([#@][\p{L}\p{N}_]+)/gu).map((part, i) =>
            i % 2 ? (
              <button
                className="inline"
                key={i}
                onClick={(e) => {
                  e.stopPropagation()
                  actions.search(part)
                }}
              >
                {part}
              </button>
            ) : (
              part
            ),
          )}
        </div>
        {p.image && (
          <button
            className="post-picture"
            aria-label={t('画像を拡大', 'Enlarge image')}
            onClick={(e) => {
              e.stopPropagation()
              actions.zoom(p.image!)
            }}
          >
            <Picture src={p.image} />
            {actions.overlay && <Maximize2 className="demo-enlarge" aria-hidden="true" size={26} />}
          </button>
        )}
        <div className="post-actions" onClick={(e) => e.stopPropagation()}>
          <button title={t('返信', 'Reply')} onClick={() => actions.reply(p)}>
            <MessageCircle />
            {p.stats[0] || ''}
          </button>
          <button
            title={t('リポスト', 'Repost')}
            className={'rp ' + (p.repost ? 'active' : '')}
            onClick={() => actions.react(p, 'repost')}
          >
            <Repeat2 />
            {p.stats[1] + Number(!!p.repost) || ''}
          </button>
          <button
            title={t('いいね', 'Like')}
            className={'fav ' + (p.like ? 'active' : '')}
            onClick={() => actions.react(p, 'like')}
          >
            <Heart />
            {p.stats[2] + Number(!!p.like) || ''}
          </button>
          <button
            title={t('ブックマーク', 'Bookmark')}
            className={'bm ' + (p.bookmark ? 'active' : '')}
            onClick={() => actions.react(p, 'bookmark')}
          >
            <Bookmark />
          </button>
          <button title={t('本文をコピー', 'Copy text')} onClick={() => actions.copy(p)}>
            <Upload />
          </button>
        </div>
      </div>
    </article>
  )
}
export function DemoFeed({
  posts,
  column,
  actions,
  selected,
  login,
}: {
  posts: Post[]
  column: Pick<Column, 'kind' | 'url'>
  actions: Interact
  selected?: string
  login: () => void
}) {
  const t = useText()
  if (column.kind === 'notifications') {
    const alerts = [
      ['like', 'すず', 'flower', '1', '週末の朝、少し早く起きて近くの公園を散歩。光がきれいだった。'],
      ['reply', '', '', '13', ''],
      ['repost', 'Kohei', 'person', '12', '最近使ってよかった開発ツールをまとめました。'],
      ['follow', 'moca', 'cat', '18', ''],
      ['like', '亮太', 'snow', '26', 'カメラを持って、知らない街へ。'],
      ['reply', '', '', '14', ''],
      ['repost', 'ヒナ', 'pink', '52', '次の週末はどこに行こう。'],
      ['follow', 'Takumi', 'face', '58', ''],
    ]
    return (
      <>
        {alerts.map(([kind, name, pic, min, body]) => {
          if (kind === 'reply')
            return (
              <Tweet
                key={min}
                p={posts.find((p) => p.id === min)!}
                selected={selected === min}
                actions={actions}
              />
            )
          const Icon = kind === 'like' ? Heart : kind === 'follow' ? UserRoundPlus : Repeat2
          const msg =
            kind === 'like'
              ? t('さんがあなたのポストをいいねしました', ' liked your post')
              : kind === 'follow'
                ? t('さんがあなたをフォローしました', ' followed you')
                : t('さんがあなたのポストをリポストしました', ' reposted your post')
          return (
            <div className={'alert ' + kind} key={min}>
              <Icon size={22} />
              <div className="grow">
                <div className="row">
                  <Avatar name={pic} />
                  {min === '1' && (
                    <>
                      <Avatar name="shiba" />
                      <Avatar name="forest" />
                    </>
                  )}
                  <span className="when">
                    {min}
                    {t('分', 'm')}
                  </span>
                </div>
                <div className={actions.widePostText ? 'wide' : ''}>
                  <b>
                    {name}
                    {min === '1' ? t('さん、他2人', ' and 2 others') : ''}
                  </b>
                  {min === '1' ? msg.replace(/^さん/, '') : msg}
                  {body && <div className="summary">{body}</div>}
                </div>
              </div>
            </div>
          )
        })}
      </>
    )
  }
  const list = getPosts(column, posts)
  if (!list.length)
    return (
      <div className="empty">
        <p>{t('該当するデモ投稿はありません', 'No matching demo posts')}</p>
        <button className="secondary" onClick={login}>
          {t('X にログイン', 'Sign in to X')}
        </button>
      </div>
    )
  return (
    <>
      {list.map((p) => (
        <Tweet key={p.id} p={p} selected={selected === p.id} actions={actions} />
      ))}
    </>
  )
}
export function DemoDetail({ post, actions, close }: { post: Post; actions: Interact; close: () => void }) {
  const t = useText()
  return (
    <Modal className="detail" title={t('ポスト', 'Post')} close={close}>
      <Tweet p={post} actions={actions} />
    </Modal>
  )
}
export function Lightbox({ src, download, close }: { src: string; download: boolean; close: () => void }) {
  const t = useText()
  return (
    <div className="lightbox" onClick={close}>
      {download && src !== 'design' && (
        <a
          className="icon"
          href={imageUrl(src)}
          download
          title={t('画像を保存', 'Save image')}
          onClick={(e) => e.stopPropagation()}
        >
          <Download size={18} />
        </a>
      )}
      <IconButton icon={X} label={t('閉じる', 'Close')} />
      <Picture src={src} />
    </div>
  )
}
