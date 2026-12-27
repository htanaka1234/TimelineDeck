import {
  BadgeCheck,
  Bookmark,
  createLucideIcon,
  Download,
  Ellipsis,
  Heart,
  Maximize2,
  MessageCircle,
  Repeat2,
  Upload,
  UserRoundPlus,
  X,
} from 'lucide-react'
import { type Column, demo, priorQuery } from '@timelinedeck/core/model'
import { priorIcon } from '@timelinedeck/dom/prior-icon'
import { selectedPostText } from '@timelinedeck/dom/selection'
import { IconButton, Modal, useText } from './controls'
import { matchesFilter, postRules } from '@timelinedeck/core/filters'
import { judgeWords, type WordRule } from '@timelinedeck/core/words'

import type { Post, Action } from '@timelinedeck/core/sample-posts'
export type { Post } from '@timelinedeck/core/sample-posts'

const PriorSearch = createLucideIcon('PriorSearch', priorIcon)
const demoTime = Math.floor(Date.now() / 1000)
const postTime = (p: Post) => demoTime - p.minutes * 60

export function getPosts(column: Pick<Column, 'kind' | 'url' | 'homeTab'>, posts: Post[]) {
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
    case 'home':
      if (column.homeTab === 'following')
        return posts.filter((p) => p.via || ['toru_camera', 'mizuki_dev', demo.handle].includes(p.handle))
      return posts.filter((p) => !['13', '14'].includes(p.id))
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
function Tweet({
  p,
  actions,
  selected,
  region,
  tile,
}: {
  p: Post
  actions: Interact
  selected?: boolean
  region?: string
  tile?: string
}) {
  const t = useText()
  function menu(e: React.MouseEvent) {
    e.stopPropagation()
    e.preventDefault()
    const text = selectedPostText(e.currentTarget.closest('article')!)
    window.deck.capabilities.postMenu?.postMenu(text, p.body, p.handle, tile)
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
        {p.via && (
          <small>
            {p.via}
            {t('さんがリポスト', ' reposted')}
          </small>
        )}
        <div className="byline">
          <b>{p.name}</b>
          {p.verified && <BadgeCheck aria-label={t('認証済み', 'Verified')} className="verified" size={16} />}
          <span className="handle">@{p.handle}</span>
          {region && <span className="when">{region}</span>}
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
              icon={PriorSearch}
              size={15}
              label={t('この投稿者の直前のポスト・リポストを検索', 'Find this author’s earlier posts and reposts')}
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
  words,
  allowed,
  actions,
  selected,
  login,
  tile,
}: {
  posts: Post[]
  column: Pick<Column, 'kind' | 'url' | 'filter' | 'wordIds' | 'homeTab' | 'showReposts'>
  words?: WordRule[]
  allowed?: WordRule[]
  actions: Interact
  selected?: string
  login: () => void
  tile?: string
}) {
  const t = useText()
  // The built-in sample timeline is Japanese. Local drafts have no X metadata.
  const sample = (post: Post) => /^\d+$/.test(post.id)
  const judge = judgeWords({ blockedWords: words, allowedWords: allowed }, column.wordIds)
  const criteria = (post: Post) => column.filter && postRules(column.filter, false, !!post.isReply)
  const whole = (post: Post) => () =>
    [post.via && t(post.via + 'さんがリポスト', post.via + ' reposted'), post.name, '@' + post.handle, post.body]
      .filter(Boolean)
      .join('\n')
  const included = (post: Post) => {
    const verdict = judge?.([post.body], whole(post))
    if (verdict) return verdict === 'show'
    return (
      (column.showReposts !== false || !post.via) &&
      !criteria(post)?.rules.some(
        (rule) => !matchesFilter(rule, sample(post) ? 'ja' : 'unknown', sample(post) ? 'JP' : 'unknown'),
      )
    )
  }
  const region = (post: Post) =>
    criteria(post)?.showRegion ? (sample(post) ? t('日本', 'Japan') : t('不明', 'Unknown')) : undefined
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
          if (kind === 'reply') {
            const reply = posts.find((p) => p.id === min)!
            if (!included(reply)) return null
            return (
              <Tweet
                key={min}
                p={reply}
                region={region(reply)}
                selected={selected === min}
                actions={actions}
                tile={tile}
              />
            )
          }
          const Icon = kind === 'like' ? Heart : kind === 'follow' ? UserRoundPlus : Repeat2
          const msg =
            kind === 'like'
              ? t('さんがあなたのポストをいいねしました', ' liked your post')
              : kind === 'follow'
                ? t('さんがあなたをフォローしました', ' followed you')
                : t('さんがあなたのポストをリポストしました', ' reposted your post')
          if (body && judge?.([body], () => name + msg + '\n' + body) === 'hide') return null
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
  const list = getPosts(column, posts).filter(included)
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
        <Tweet key={p.id} p={p} selected={selected === p.id} actions={actions} region={region(p)} tile={tile} />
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
