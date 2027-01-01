'use client'

import { Check, Copy, Globe, Plus, RefreshCw, ShieldCheck, Trash2, Wifi, WifiOff, X, Zap } from 'lucide-react'
import { useState } from 'react'
import { EXTERNAL_EMBED_SOURCES } from '../services/embedSources'
import type { ProviderConfig, ProviderHealth, ProviderType } from '../types/movie'

interface SourceDrawerProps {
  open: boolean
  onClose: () => void
  providers: ProviderConfig[]
  activeProviderId: string
  healthMap: Record<string, ProviderHealth>
  isProbing: boolean
  disabledEmbedIds: string[]
  zeroAdOnly: boolean
  onToggleZeroAdOnly: () => void
  onToggleEmbedSource: (id: string) => void
  onSelectProvider: (id: string) => void
  onAutoSelectFastest: () => void
  onReprobe: () => void
  onAddCustomProvider: (name: string, baseUrl: string, type: ProviderType) => void
  onRemoveCustomProvider: (id: string) => void
}

export function SourceDrawer({
  open,
  onClose,
  providers,
  activeProviderId,
  healthMap,
  isProbing,
  disabledEmbedIds,
  zeroAdOnly,
  onToggleZeroAdOnly,
  onToggleEmbedSource,
  onSelectProvider,
  onAutoSelectFastest,
  onReprobe,
  onAddCustomProvider,
  onRemoveCustomProvider,
}: SourceDrawerProps) {
  const [showAddForm, setShowAddForm] = useState(false)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [type, setType] = useState<ProviderType>('kkphim')
  const [formError, setFormError] = useState<string | null>(null)
  const [copiedDns, setCopiedDns] = useState<'android' | 'doh' | null>(null)

  const copyDns = (key: 'android' | 'doh', value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {})
    setCopiedDns(key)
    window.setTimeout(() => setCopiedDns(null), 2000)
  }

  if (!open) return null

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedUrl = baseUrl.trim().replace(/\/+$/, '')
    const trimmedName = name.trim()
    if (!trimmedName || !trimmedUrl) {
      setFormError('Vui lòng nhập tên nguồn và URL API')
      return
    }
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      setFormError('URL phải bắt đầu bằng https:// hoặc http://')
      return
    }
    setFormError(null)
    onAddCustomProvider(trimmedName, trimmedUrl, type)
    setName('')
    setBaseUrl('')
    setShowAddForm(false)
  }

  return (
    <div
      onClick={onClose}
      className="backdrop-enter fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-enter max-h-[86svh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-emerald-400/20 bg-[#10141c]/95 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-zinc-100 shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_40px_rgba(16,185,129,0.1)] backdrop-blur-2xl sm:rounded-3xl sm:p-6"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">Nguồn API Phim</h2>
            <p className="text-xs text-slate-400">
              Tự động đo tốc độ & chuyển đổi giữa 8 nguồn phát phim
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-full p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAutoSelectFastest}
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-4 py-2 text-xs font-extrabold text-[#06140f] transition hover:bg-emerald-300"
          >
            <Zap className="h-3.5 w-3.5" />
            Tự chọn nhanh nhất
          </button>
          <button
            type="button"
            onClick={onReprobe}
            disabled={isProbing}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#252938] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            {isProbing ? 'Đang kiểm tra...' : 'Đo lại tốc độ'}
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/10 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm nguồn
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleSubmit}
            className="mt-4 space-y-2.5 rounded-2xl border border-emerald-400/20 bg-[#161c26] p-4"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Tên nguồn (VD: Mirror 1)"
                className="rounded-xl border border-white/10 bg-[#0c1016] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
              />
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ProviderType)}
                className="rounded-xl border border-white/10 bg-[#0c1016] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
              >
                <option value="kkphim">Chuẩn KKPhim / OPhim</option>
                <option value="nguonc">Chuẩn NguonC</option>
              </select>
            </div>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://phimapi.com"
              className="w-full rounded-xl border border-white/10 bg-[#0c1016] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
            />
            {formError && <p className="text-xs font-medium text-rose-400">{formError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-full px-3.5 py-1.5 text-xs font-medium text-zinc-400 hover:text-white"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-full bg-emerald-400 px-4 py-1.5 text-xs font-extrabold text-[#06140f] hover:bg-emerald-300"
              >
                Lưu & Kiểm tra
              </button>
            </div>
          </form>
        )}

        {/* 4-Layer Ad-Shield Control Panel */}
        <div className="mt-5 space-y-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.07] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                Lá chắn Chặn Quảng Cáo Toàn Diện
              </p>
              <p className="text-[11px] leading-relaxed text-zinc-300">
                Mặc định ưu tiên phát trước các server sạch (`0% QC`) của KKPhim & NguonC, vẫn hiển thị đủ 6 server quốc tế HD/4K (VidFast, VidLink, VidSrc...) ngay bên cạnh. Bật công tắc bên cạnh nếu bạn muốn ẩn hẳn các server quốc tế.
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleZeroAdOnly}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-extrabold transition ${
                zeroAdOnly
                  ? 'bg-emerald-400 text-[#06140f] shadow-[0_6px_18px_rgba(52,211,153,0.4)]'
                  : 'border border-white/15 bg-white/[0.07] text-zinc-300 hover:text-white'
              }`}
            >
              {zeroAdOnly ? 'Chỉ nguồn 0% QC: Bật' : 'Chỉ nguồn 0% QC: Tắt'}
            </button>
          </div>

          <div className="space-y-2 border-t border-emerald-400/15 pt-3">
            <p className="text-[11px] font-bold text-zinc-200">
              Chặn 100% quảng cáo cả bên trong VidFast / VidSrc (miễn phí, không cần cài app):
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => copyDns('android', 'dns.adguard-dns.com')}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0c1016] px-3 py-2 text-left transition hover:border-emerald-400/40"
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-emerald-300">Android / iOS Private DNS</p>
                  <p className="truncate font-mono text-[11px] text-white">dns.adguard-dns.com</p>
                </div>
                {copiedDns === 'android' ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                )}
              </button>

              <button
                type="button"
                onClick={() => copyDns('doh', 'https://dns.adguard-dns.com/dns-query')}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0c1016] px-3 py-2 text-left transition hover:border-emerald-400/40"
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-emerald-300">Chrome / Edge Secure DNS</p>
                  <p className="truncate font-mono text-[11px] text-white">dns.adguard-dns.com/dns-query</p>
                </div>
                {copiedDns === 'doh' ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                )}
              </button>
            </div>
            <p className="text-[10.5px] text-zinc-400">
              Android: Cài đặt → Kết nối → DNS riêng tư → dán dòng trên. Chrome/Edge: Cài đặt → Quyền riêng tư → Bảo mật → Dùng DNS bảo mật → Tùy chỉnh.
            </p>
          </div>
        </div>

        {/* Vietnamese Catalog Providers */}
        <div className="mt-5 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Kho phim & Vietsub ({providers.length} nguồn)
          </p>
          {providers.map((provider) => {
            const health = healthMap[provider.id]
            const isActive = provider.id === activeProviderId
            const status = health?.status ?? 'checking'

            return (
              <div
                key={provider.id}
                onClick={() => onSelectProvider(provider.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && onSelectProvider(provider.id)}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-4 transition ${
                  isActive
                    ? 'border-emerald-400/60 bg-[#1a2420]'
                    : 'border-white/10 bg-[#171a24] hover:border-white/20 hover:bg-[#222634]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">{provider.name}</span>
                    {provider.supportsHls && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        HLS
                      </span>
                    )}
                    {isActive && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400 px-2 py-0.5 text-[10px] font-extrabold text-[#06140f]">
                        <Check className="h-2.5 w-2.5" /> Đang dùng
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-400">{provider.description}</p>
                </div>

                <div className="flex items-center gap-2">
                  {status === 'online' ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600">
                      <Wifi className="h-3.5 w-3.5" />
                      {health.latencyMs}ms
                    </span>
                  ) : status === 'offline' ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600">
                      <WifiOff className="h-3.5 w-3.5" />
                      Lỗi
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-400">Đang đo...</span>
                  )}

                  {provider.isCustom && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveCustomProvider(provider.id)
                      }}
                      title="Xóa nguồn tùy chỉnh"
                      className="rounded-full p-1.5 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* 6 International Backup Stream Sources */}
        <div className="mt-6 space-y-2.5 border-t border-black/[0.07] pt-5">
          <div className="flex items-center justify-between">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              <Globe className="h-3.5 w-3.5" />
              Server Quốc Tế ({EXTERNAL_EMBED_SOURCES.length - disabledEmbedIds.length}/
              {EXTERNAL_EMBED_SOURCES.length})
            </p>
            <span className="text-[11px] font-medium text-zinc-500">Ưu tiên: HLS 0% QC · Dự phòng: VidFast</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {EXTERNAL_EMBED_SOURCES.map((src) => {
              const enabled = !disabledEmbedIds.includes(src.id)
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => onToggleEmbedSource(src.id)}
                  className={`flex items-start justify-between gap-2 rounded-2xl border p-3.5 text-left transition ${
                    enabled
                      ? 'border-white/15 bg-[#252938] hover:border-white/30'
                      : 'border-white/[0.06] bg-[#171a24] opacity-50 hover:opacity-80'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white">{src.name}</span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                        {src.badge}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">
                      {src.description}
                    </p>
                  </div>
                  <span
                    className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                      enabled ? 'bg-emerald-500' : 'bg-zinc-300'
                    }`}
                  />
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
