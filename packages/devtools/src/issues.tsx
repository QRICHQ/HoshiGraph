/** Error overlay and hot-reload notices (D178), drawn over the game frame. */
import type { Viewport } from '@hoshigraph/core'
import type { BundleDiagnostic, ReloadReport } from '@hoshigraph/runtime'
import { type ReactNode, useState } from 'react'
import { openInEditor, position } from './client'

function IssueRow({ issue, root }: { issue: BundleDiagnostic; root: string }): ReactNode {
  const at = position(issue)
  return (
    <div className="issue">
      <div className="row">
        <span className="mono err">{issue.code}</span>
        {at ? (
          <button
            type="button"
            className="link mono"
            title="在编辑器中打开"
            onClick={() => openInEditor(root, issue)}
          >
            {at}
          </button>
        ) : null}
      </div>
      <div className="msg">{issue.message}</div>
    </div>
  )
}

/** Compile errors: the previous build keeps running, so the card never blocks the game. */
export function CompileCard({
  issues,
  root,
}: {
  issues: BundleDiagnostic[]
  root: string
}): ReactNode {
  const [collapsed, setCollapsed] = useState(false)
  if (!issues.length) return null
  return (
    <div className="card live" style={collapsed ? { maxHeight: 'none' } : undefined}>
      <div className="row title">
        <strong className="grow">
          编译错误 {issues.length} 处 <span className="dim">· 仍在运行上一次成功的版本</span>
        </strong>
        <button type="button" onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? '展开' : '收起'}
        </button>
      </div>
      {collapsed
        ? null
        : issues.map((issue, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: each notification replaces the whole list
            <IssueRow key={index} issue={issue} root={root} />
          ))}
    </div>
  )
}

/** Runtime errors stop the game, so the card blocks it and offers ways out. */
export function RuntimeBlocker({
  issues,
  root,
  restartLabel,
  onRestartLabel,
  onTitle,
  onNewGame,
  onDismiss,
}: {
  issues: BundleDiagnostic[]
  root: string
  restartLabel: string | null
  onRestartLabel(): void
  onTitle(): void
  onNewGame(): void
  onDismiss(): void
}): ReactNode {
  return (
    <div className="blocker live">
      <div className="card">
        <div className="row title">
          <strong className="grow">运行时错误</strong>
        </div>
        {issues.map((issue, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: each notification replaces the whole list
          <IssueRow key={index} issue={issue} root={root} />
        ))}
        <div className="actions" style={{ padding: '0 10px 10px' }}>
          <button type="button" onClick={onDismiss} title="隐藏这张卡片，游戏保持当前状态">
            隐藏
          </button>
          <button type="button" onClick={onNewGame}>
            重新开始
          </button>
          <button type="button" onClick={onTitle}>
            返回标题
          </button>
          <button
            type="button"
            className="primary"
            disabled={!restartLabel}
            title={
              restartLabel ? `保留变量，从 ${restartLabel} 开头重新执行` : '当前段落不能直接跳转'
            }
            onClick={onRestartLabel}
          >
            重启本段
          </button>
        </div>
      </div>
    </div>
  )
}

export interface Notice {
  id: number
  report: ReloadReport
}
const HOW: Record<ReloadReport['how'], string> = {
  exact: '已热更新，位置不变',
  successor: '当前行已删除，停在下一条语句之前',
  'label-restart': '已从段落开头重启',
  'full-restart': '已完全重启',
}

export function Notices({
  notices,
  root,
  onClose,
}: {
  notices: Notice[]
  root: string
  onClose(id: number): void
}): ReactNode {
  if (!notices.length) return null
  return (
    <div className="toasts">
      {notices.map(({ id, report }) => {
        const restart = report.how === 'label-restart' || report.how === 'full-restart'
        // Hot reload keeps deleted variables (D165), so only additions are reported here.
        const added = report.load?.vars.added ?? []
        return (
          <div key={id} className={`toast live ${restart ? 'restart' : report.how}`}>
            <div className="row">
              <strong className="grow">{HOW[report.how]}</strong>
              {restart ? (
                <button type="button" className="link" onClick={() => onClose(id)}>
                  关闭
                </button>
              ) : null}
            </div>
            {report.how !== 'exact' ? <div className="dim">{report.reason}</div> : null}
            {restart && report.at ? (
              <div>
                重启位置：
                <button
                  type="button"
                  className="link mono"
                  onClick={() => openInEditor(root, report.at ?? {})}
                >
                  {report.at.label} · {position(report.at)}
                </button>
              </div>
            ) : null}
            {added.length ? <div className="dim mono">新增变量：{added.join(', ')}</div> : null}
            {report.assets.length ? (
              <div className="faint">素材更新：{report.assets.join(', ')}</div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** Safe area, visible area and letterbox bars in the frame's CSS pixels (D179). */
export function SafeArea({
  viewport,
  size,
}: {
  viewport: Viewport
  size: { w: number; h: number }
}): ReactNode {
  const { box, safe, visible, scale, origin, insets } = viewport
  const toCss = (rect: { x: number; y: number; w: number; h: number }) => ({
    left: origin.x + rect.x * scale,
    top: origin.y + rect.y * scale,
    width: rect.w * scale,
    height: rect.h * scale,
  })
  const letterbox = box.w < size.w - 0.5 || box.h < size.h - 0.5
  const safeCss = toCss(safe)
  return (
    <div className="safe">
      {letterbox ? (
        <div
          className="bars"
          style={{
            clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${box.x}px ${box.y}px, ${box.x}px ${box.y + box.h}px, ${box.x + box.w}px ${box.y + box.h}px, ${box.x + box.w}px ${box.y}px, ${box.x}px ${box.y}px)`,
          }}
        />
      ) : null}
      <div className="box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
      <div className="safe-rect" style={safeCss} />
      {insets.top + insets.right + insets.bottom + insets.left > 0 ? (
        <div
          className="insets"
          style={{
            left: box.x + insets.left,
            top: box.y + insets.top,
            width: box.w - insets.left - insets.right,
            height: box.h - insets.top - insets.bottom,
          }}
          title="设备 insets 之内（刘海、圆角）"
        />
      ) : null}
      <span className="tag" style={{ left: box.x + 4, top: box.y + 4 }}>
        可见 {Math.round(visible.w)}×{Math.round(visible.h)}
      </span>
      <span
        className="tag"
        style={{ left: safeCss.left + 4, top: safeCss.top + safeCss.height - 22, color: '#f2c14e' }}
      >
        安全区 {safe.w}×{safe.h} · ×{scale.toFixed(3)}
      </span>
    </div>
  )
}
