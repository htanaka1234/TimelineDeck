import { traffic } from './timeline-traffic.mjs'

if (window === top && location.origin === 'https://x.com') traffic()
