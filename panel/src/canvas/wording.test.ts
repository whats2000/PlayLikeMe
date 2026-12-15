import { describe, expect, it } from 'vitest'
import en from '../i18n/locales/en.json'
import ja from '../i18n/locales/ja.json'
import zhCN from '../i18n/locales/zh-CN.json'
import zhTW from '../i18n/locales/zh-TW.json'

// The demo's words for a frame from an earlier run on the canvas: the chip says 上次 and the
// tooltip 畫面：上次執行的（…）, not 錄製.
describe('canvas wording: a frame from an earlier run', () => {
  it('is 上次 (the last run) on the node chip and in the tooltip, in every language', () => {
    expect(zhTW.canvas.recorded).toBe('上次')
    expect(zhTW.canvas.tipSrcRec).toBe('畫面：上次執行的（{r} 第 {n} 步；這次還沒遇到）')
    expect(zhCN.canvas.recorded).toBe('上次')
    expect(zhCN.canvas.tipSrcRec).toBe('画面：上次执行的（{r} 第 {n} 步；这次还没遇到）')
    expect(en.canvas.recorded).toBe('last run')
    expect(en.canvas.tipSrcRec).toBe('Frame: from the last run ({r} step {n}; not reached in this run)')
    expect(ja.canvas.recorded).toBe('前回')
    expect(ja.canvas.tipSrcRec).toBe('画面：前回の実行（{r} ステップ {n}。この実行ではまだ）')
  })
})
