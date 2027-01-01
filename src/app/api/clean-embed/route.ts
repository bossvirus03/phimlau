import { NextRequest, NextResponse } from 'next/server'
import { isSafePublicUrl } from '@/lib/m3u8Stripper'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const AD_SCRIPT_PATTERNS = [
  /popads/i,
  /popcash/i,
  /adsterra/i,
  /monetag/i,
  /propellerads/i,
  /exoclick/i,
  /hilltopads/i,
  /trafficjunky/i,
  /juicyads/i,
  /acscdn/i,
  /alwingulla/i,
  /onclick/i,
  /doubleclick/i,
  /googlesyndication/i,
  /googleadservices/i,
  /disable-devtool/i,
  /devtools-detector/i,
  /histats\.com/i,
  /amung\.us/i,
  /mc\.yandex/i,
  /quangcao/i,
  /8xbet|kubet|jun88|okvip|hi88|shbet|new88|mb66|f8bet|789bet|go88|sunwin|hitclub/i,
]

const RUNTIME_AD_SHIELD = `<script>
(function () {
  var BLOCKED_HOST = /(popads|popcash|adsterra|monetag|propellerads|exoclick|hilltopads|acscdn|alwingulla|doubleclick|googlesyndication|googleadservices|histats|amung\\.us|8xbet|kubet|jun88|okvip|hi88|shbet|new88|f8bet|789bet|go88|sunwin|hitclub|shopee|lazada|tiktok)/i;
  var BLOCKED_SCHEME = /^(intent|market|itms-apps|itms-appss|shopee|lazada|tiktok|snssdk|fb|tg|whatsapp):/i;
  try {
    Object.defineProperty(window, 'open', {
      value: function () { return null; },
      writable: false,
      configurable: false
    });
  } catch (e) {
    window.open = function () { return null; };
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (BLOCKED_SCHEME.test(href) || BLOCKED_HOST.test(href) || a.target === '_blank') {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  var origClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function () {
    if (this && this.tagName === 'A') {
      var href = this.getAttribute('href') || '';
      if (BLOCKED_SCHEME.test(href) || BLOCKED_HOST.test(href) || this.target === '_blank') {
        return;
      }
    }
    return origClick.apply(this, arguments);
  };
  if (window.fetch) {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (BLOCKED_HOST.test(url)) {
        return Promise.resolve(new Response('', { status: 204 }));
      }
      return origFetch(input, init);
    };
  }
})();
</script>`

function sanitizeEmbedHtml(html: string, finalUrl: string): { cleaned: string; strippedCount: number } {
  let strippedCount = 0

  // 1. Strip ad / popup / anti-devtool <script> tags
  let cleaned = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (block) => {
    if (AD_SCRIPT_PATTERNS.some((re) => re.test(block))) {
      strippedCount += 1
      return ''
    }
    return block
  })

  // 2. Strip external ad iframes
  cleaned = cleaned.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, (block) => {
    if (AD_SCRIPT_PATTERNS.some((re) => re.test(block))) {
      strippedCount += 1
      return ''
    }
    return block
  })

  // 3. Inject <base> + Zero-Popup Runtime Shield right after <head>
  const baseHref = finalUrl.endsWith('/') ? finalUrl : finalUrl.replace(/\/[^/]*$/, '/')
  const injection = `<base href="${baseHref}">\n${RUNTIME_AD_SHIELD}`

  if (/<head\b[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head\b[^>]*>/i, (match) => `${match}\n${injection}`)
  } else {
    cleaned = `${injection}\n${cleaned}`
  }

  return { cleaned, strippedCount }
}

export async function GET(request: NextRequest) {
  const target = request.nextUrl.searchParams.get('url')
  if (!target) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })
  }

  const parsed = isSafePublicUrl(target)
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid or blocked URL' }, { status: 400 })
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: `${parsed.origin}/`,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    })

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Upstream HTTP ${upstream.status}` },
        { status: upstream.status },
      )
    }

    const contentType = upstream.headers.get('content-type') || ''
    if (!contentType.includes('text/html')) {
      return NextResponse.json({ error: 'Upstream is not HTML' }, { status: 415 })
    }

    const html = await upstream.text()
    const finalUrl = upstream.url || parsed.toString()
    const { cleaned, strippedCount } = sanitizeEmbedHtml(html, finalUrl)

    return new NextResponse(cleaned, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Omni-Scripts-Stripped': String(strippedCount),
      },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to sanitize embed'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
