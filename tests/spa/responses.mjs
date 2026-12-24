import { Timeline } from './posts.mjs'

const second = 1000
// Average time between new posts. Lists and searches differ like real, quiet and busy ones.
const pace = { home: 12 * second, list: 25 * second, search: 20 * second, bookmarks: 600 * second }
// X's published windows are 15 minutes long.
const limits = {
  HomeTimeline: 500,
  HomeLatestTimeline: 500,
  ListLatestTweetsTimeline: 500,
  SearchTimeline: 50,
  Bookmarks: 500,
  NotificationsTimeline: 180,
}
const windowMs = 15 * 60 * second

export const viewer = { id: '1000000', handle: 'bench', name: 'Bench', verified: false }

export function userResult(user) {
  return {
    __typename: 'User',
    id: Buffer.from('User:' + user.id).toString('base64'),
    rest_id: user.id,
    affiliates_highlighted_label: {},
    avatar: { image_url: `https://pbs.twimg.com/profile_images/${user.id}/avatar_normal.png` },
    core: { created_at: 'Thu Jan 01 00:00:00 +0000 2015', name: user.name, screen_name: user.handle },
    dm_permissions: { can_dm: true },
    has_graduated_access: true,
    is_blue_verified: user.verified,
    legacy: {
      default_profile: true,
      default_profile_image: false,
      description: '',
      entities: { description: { urls: [] } },
      fast_followers_count: 0,
      favourites_count: 120,
      followers_count: 340,
      friends_count: 210,
      has_custom_timelines: false,
      is_translator: false,
      listed_count: 2,
      media_count: 15,
      normal_followers_count: 340,
      pinned_tweet_ids_str: [],
      possibly_sensitive: false,
      profile_interstitial_type: '',
      statuses_count: 1200,
      translator_type: 'none',
      want_retweets: false,
      withheld_in_countries: [],
    },
    location: { location: '' },
    media_permissions: { can_media_tag: true },
    parody_commentary_fan_label: 'None',
    profile_image_shape: 'Circle',
    privacy: { protected: false },
    relationship_perspectives: { following: true },
    tipjar_settings: {},
    verification: { verified: false },
  }
}

const date = (time) =>
  new Date(time).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (\S+) GMT$/, '$1 $3 $2 $5 +0000 $4')

function media(item, post, index, offset) {
  const url = `https://pbs.twimg.com/media/${item.key}.${item.width}x${item.height}.png`
  const { width: w, height: h } = item
  const size = (limit, resize) => {
    const scale = Math.min(1, limit / Math.max(w, h))
    return { w: Math.round(w * scale), h: Math.round(h * scale), resize }
  }
  return {
    display_url: 'pic.x.com/bench',
    expanded_url: `https://x.com/${post.user.handle}/status/${post.id}/photo/${index + 1}`,
    ext_media_availability: { status: 'Available' },
    features: { large: { faces: [] }, orig: { faces: [] } },
    id_str: item.id,
    indices: [offset, offset + 23],
    media_key: '3_' + item.id,
    media_results: { result: { media_key: '3_' + item.id } },
    media_url_https: url,
    original_info: { focus_rects: [], height: h, width: w },
    sizes: {
      large: size(2048, 'fit'),
      medium: size(1200, 'fit'),
      small: size(680, 'fit'),
      thumb: { w: 150, h: 150, resize: 'crop' },
    },
    type: 'photo',
    url: 'https://t.co/bench00000',
  }
}

export function tweetResult(post) {
  const quoted = post.quoted
  const link = 'https://t.co/bench00000'
  const original = post.reposted ?? post
  const text = post.reposted ? `RT @${original.user.handle}: ${original.text}` : post.text
  const length = [...text].length
  const items = original.media.map((item, index) => media(item, original, index, length + 1))
  const hashtags = [...text.matchAll(/#([^\s#]+)/g)].map((match) => {
    const start = [...text.slice(0, match.index)].length
    return { indices: [start, start + [...match[0]].length], text: match[1] }
  })
  return {
    __typename: 'Tweet',
    rest_id: post.id,
    core: { user_results: { result: userResult(post.user) } },
    unmention_data: {},
    edit_control: {
      edit_tweet_ids: [post.id],
      editable_until_msecs: String(post.time + 3600000),
      is_edit_eligible: false,
      edits_remaining: '5',
    },
    is_translatable: false,
    views: { count: String(post.views), state: 'EnabledWithCount' },
    source: '<a href="https://mobile.x.com" rel="nofollow">X Web App</a>',
    grok_analysis_button: false,
    ...(quoted && { quoted_status_result: { result: tweetResult(quoted) } }),
    legacy: {
      bookmark_count: Math.floor(post.likes / 20),
      bookmarked: false,
      conversation_id_str: post.id,
      created_at: date(post.time),
      display_text_range: [0, length],
      entities: {
        hashtags,
        ...(items.length && { media: items }),
        symbols: [],
        timestamps: [],
        urls: [],
        user_mentions: [],
      },
      ...(items.length && { extended_entities: { media: items } }),
      favorite_count: post.likes,
      favorited: false,
      full_text: items.length ? text + ' ' + link : text,
      id_str: post.id,
      is_quote_status: !!quoted,
      ...(quoted && {
        quoted_status_id_str: quoted.id,
        quoted_status_permalink: {
          url: link,
          expanded: `https://x.com/${quoted.user.handle}/status/${quoted.id}`,
          display: `x.com/${quoted.user.handle}/…`,
        },
      }),
      lang: /[ぁ-ん]/.test(text) ? 'ja' : 'en',
      possibly_sensitive: false,
      quote_count: Math.floor(post.reposts / 10),
      reply_count: post.replies,
      retweet_count: post.reposts,
      retweeted: false,
      user_id_str: post.user.id,
      ...(post.reposted && { retweeted_status_result: { result: tweetResult(post.reposted) } }),
    },
  }
}

const item = (post) => ({
  itemType: 'TimelineTweet',
  __typename: 'TimelineTweet',
  tweet_results: { result: tweetResult(post) },
  tweetDisplayType: 'Tweet',
})
const entry = (entryId, sortIndex, itemContent) => ({
  entryId,
  sortIndex,
  content: { entryType: 'TimelineTimelineItem', __typename: 'TimelineTimelineItem', itemContent },
})
const cursor = (type, value, sortIndex) => ({
  entryId: `cursor-${type.toLowerCase()}-${sortIndex}`,
  sortIndex: String(sortIndex),
  content: { entryType: 'TimelineTimelineCursor', __typename: 'TimelineTimelineCursor', value, cursorType: type },
})

function timeline(posts, previousTop, wrap = (post) => entry('tweet-' + post.id, post.id, item(post))) {
  const top = posts[0]?.id ?? previousTop
  const entries = posts.map(wrap)
  entries.push(cursor('Top', 'top:' + top, BigInt(top) + 1n))
  if (posts.length) entries.push(cursor('Bottom', 'bottom:' + posts.at(-1).id, BigInt(posts.at(-1).id) - 1n))
  return { instructions: [{ type: 'TimelineAddEntries', entries }], responseObjects: { feedbackActions: [] } }
}

function notification(post) {
  const names = [post.user]
  return entry('notification-' + post.id, String(post.time), {
    itemType: 'TimelineNotification',
    __typename: 'TimelineNotification',
    id: post.id,
    notification_icon: 'heart_icon',
    rich_message: {
      rtl: false,
      text: `${post.user.name}さんがあなたのポストをいいねしました`,
      entities: [
        {
          fromIndex: 0,
          toIndex: [...post.user.name].length,
          ref: { type: 'TimelineRichTextUser', user_results: { result: userResult(post.user) } },
        },
      ],
    },
    notification_url: { url: 'https://x.com/bench/likes', urlType: 'ExternalUrl', urtEndpointOptions: undefined },
    template: {
      __typename: 'TimelineNotificationAggregateUserActions',
      target_objects: [
        {
          __typename: 'TimelineNotificationTweetRef',
          tweet_results: {
            result: tweetResult({ ...post, user: viewer, media: [], quoted: undefined, reposted: undefined }),
          },
        },
      ],
      from_users: names.map((user) => ({
        __typename: 'TimelineNotificationUserRef',
        user_results: { result: userResult(user) },
      })),
    },
    timestamp_ms: new Date(post.time).toISOString(),
  })
}

export class Backend {
  constructor(start = Date.now()) {
    this.start = start
    this.timelines = new Map()
    this.usage = new Map()
  }
  source(name, interval) {
    if (!this.timelines.has(name)) this.timelines.set(name, new Timeline(name, this.start, interval))
    return this.timelines.get(name)
  }
  page(source, variables, now, wrap) {
    const [direction, id] = String(variables.cursor ?? '').split(':')
    const count = Math.min(variables.count ?? 20, 40)
    if (direction === 'top') return timeline(source.after(id, now), id, wrap)
    if (direction === 'bottom') return timeline(source.before(id, count), id, wrap)
    return timeline(source.latest(now, count), undefined, wrap)
  }
  // Headers that X sends with a read. The apps pace automatic refreshes with them.
  rate(account, operation, now) {
    const limit = limits[operation]
    if (!limit) return {}
    const key = account + '/' + operation
    let usage = this.usage.get(key)
    if (!usage || usage.reset <= now) this.usage.set(key, (usage = { used: 0, reset: now + windowMs }))
    usage.used++
    return {
      'x-rate-limit-limit': String(limit),
      'x-rate-limit-remaining': String(Math.max(0, limit - usage.used)),
      'x-rate-limit-reset': String(Math.ceil(usage.reset / 1000)),
    }
  }
  // Returns undefined for operations nobody has modelled, so the server can report them.
  graphql(operation, variables, now) {
    const user = userResult(viewer)
    switch (operation) {
      case 'HomeTimeline':
      case 'HomeLatestTimeline':
        return { home: { home_timeline_urt: this.page(this.source(operation, pace.home), variables, now) } }
      case 'ListLatestTweetsTimeline':
      case 'ListRankedTweetsTimeline':
        return {
          list: {
            tweets_timeline: {
              timeline: this.page(this.source('list/' + variables.listId, pace.list), variables, now),
            },
          },
        }
      case 'ListByRestId':
        return { list: listResult(variables.listId) }
      case 'SearchTimeline': {
        const source = this.source('search/' + variables.rawQuery, pace.search)
        return { search_by_raw_query: { search_timeline: { timeline: this.page(source, variables, now) } } }
      }
      case 'Bookmarks':
        return {
          bookmark_timeline_v2: { timeline: this.page(this.source('bookmarks', pace.bookmarks), variables, now) },
        }
      case 'NotificationsTimeline': {
        const source = this.source('notifications/' + variables.timeline_type, pace.search * 3)
        const result = {
          ...user,
          notification_timeline: { id: 'bench', timeline: this.page(source, variables, now, notification) },
        }
        return { viewer_v2: { user_results: { result } } }
      }
      case 'ViewerBadgeCounts':
        return {
          viewer_v2: {
            user_results: {
              result: {
                ...user,
                badge_counts: { ntab_unread_count: 0, dm_unread_count: 0, total_unread_count: 0 },
              },
            },
          },
        }
      case 'UserByScreenName':
        return { user: { result: user } }
      case 'PinnedTimelines':
        return { pinned_timelines: { pinned_timelines: [] } }
      case 'GetUserClaims':
        return { viewer_v2: { claims: [] } }
      case 'grokAccountJwtQuery':
        return { grok_account_jwt: null }
      case 'usePremiumPaywallOnLoadMutation':
        return { journeys_to_route_path: null }
      case 'DataSaverMode':
        return { data_saver_mode: { data_saver: { browser: { data_saver_mode: false } } } }
    }
  }
}

function listResult(id) {
  const owner = userResult(viewer)
  return {
    id: Buffer.from('List:' + id).toString('base64'),
    id_str: id,
    rest_id: id,
    name: '試験リスト ' + String(id).slice(-2),
    description: '',
    created_at: Date.UTC(2024, 0, 1),
    default_banner_media: {},
    facepile_urls: [],
    followers_context: '0 followers',
    following: true,
    is_member: false,
    member_count: 48,
    members_context: '48 members',
    mode: 'Public',
    muting: false,
    pinning: false,
    subscriber_count: 0,
    user_results: { result: owner },
  }
}

export const settings = {
  screen_name: viewer.handle,
  language: 'ja',
  country_code: 'jp',
  protected: false,
  always_use_https: true,
  use_cookie_personalization: false,
  sleep_time: { enabled: false, end_time: null, start_time: null },
  geo_enabled: false,
  discoverable_by_email: false,
  discoverable_by_mobile_phone: false,
  display_sensitive_media: false,
  allow_contributor_request: 'none',
  allow_dms_from: 'following',
  allow_dm_groups_from: 'following',
  allow_media_tagging: 'all',
  mention_filter: 'unfiltered',
  ranked_timeline_setting: 1,
  ranked_timeline_eligible: true,
  translator_type: 'none',
}

const telemetry =
  /\/(viewer_context|app_context|client_event)\.json$|\/session\/update\.json$|\/script-load-failure$|\/dcm_local_id$/

// The remaining REST endpoints that every page calls. Telemetry is accepted and dropped.
export function rest(url) {
  const { hostname, pathname } = url
  if (hostname === 'analytics.twitter.com' || telemetry.test(pathname)) return {}
  if (pathname.endsWith('/account/settings.json')) return settings
  if (pathname.endsWith('/hashflags.json')) return []
  if (pathname.endsWith('/clients/permissionsState')) return {}
  if (pathname.endsWith('/live_pipeline/update_subscriptions.json')) return { status: 'OK' }
  if (pathname.endsWith('/fleets/v1/fleetline')) return { threads: [], refresh_delay_secs: 60 }
  if (pathname.endsWith('/fleets/v1/avatar_content')) return { users: {}, refresh_delay_secs: 300 }
}
