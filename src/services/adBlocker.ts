import Hls, { type HlsConfig } from 'hls.js'
import { stripAdsFromM3u8 } from '../lib/m3u8Stripper'

export { stripAdsFromM3u8 }

/**
 * Creates a custom HLS.js loader class that strips ad segments from .m3u8 playlists
 * before HLS.js parses or downloads them (client-side backup on top of /api/m3u8).
 */
export function createAdBlockHlsLoader(
  onAdsBlocked?: (count: number) => void,
): NonNullable<HlsConfig['pLoader']> {
  const BaseLoader = Hls.DefaultConfig.loader

  class AdBlockPlaylistLoader extends BaseLoader {
    override load(
      context: Parameters<InstanceType<typeof BaseLoader>['load']>[0],
      config: Parameters<InstanceType<typeof BaseLoader>['load']>[1],
      callbacks: Parameters<InstanceType<typeof BaseLoader>['load']>[2],
    ) {
      const wrappedCallbacks: typeof callbacks = {
        ...callbacks,
        onSuccess: (response, stats, ctx, networkDetails) => {
          if (
            typeof response.data === 'string' &&
            (ctx.type === 'level' ||
              ctx.type === 'manifest' ||
              response.url.includes('.m3u8'))
          ) {
            const { cleaned, removedSegments } = stripAdsFromM3u8(response.data)
            if (removedSegments > 0) {
              onAdsBlocked?.(removedSegments)
              response = { ...response, data: cleaned }
            }
          }
          callbacks.onSuccess(response, stats, ctx, networkDetails)
        },
      }
      super.load(context, config, wrappedCallbacks)
    }
  }

  return AdBlockPlaylistLoader as unknown as NonNullable<HlsConfig['pLoader']>
}
