/* ========================================
   Mailbox - 邮件账号管理
   账号记录保存在本地 Cookie，不上传服务器
======================================== */

;(function () {
  'use strict'

  const CONFIG = {
    MAIL_ITEMS_PER_PAGE: 10,
    DEFAULT_ITEMS_PER_PAGE: 10,
    API_BASE: '/api/mail-all',
    AI_API: '/api/ai',
    REFRESH_TOKEN_API: '/api/refresh-token',
    CLEAR_INBOX_API: '/api/process-inbox',
    CLEAR_JUNK_API: '/api/process-junk'
  }

  let aiController = null

  const state = {
    emailData: [],
    mailData: [],
    currentPage: 1,
    currentMailPage: 1,
    itemsPerPage: CONFIG.DEFAULT_ITEMS_PER_PAGE,
    selectedItems: [],
    searchKeyword: '',
    groupFilter: 'all',
    currentAccountIndex: null,
    currentMailbox: 'INBOX',
    currentMailIndex: null,
    importTab: 'paste'
  }

  const $ = (sel, ctx = document) => ctx.querySelector(sel)
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)]

  /* ---------- Loading ---------- */
  const showLoading = () => $('#loading-overlay').style.display = 'flex'
  const hideLoading = () => $('#loading-overlay').style.display = 'none'

  /* ---------- 模态框 ---------- */
  const openModal = (id) => $(`#${id}`).style.display = 'flex'
  const closeModal = (id) => $(`#${id}`).style.display = 'none'
  const closeAllModals = () => {
    $$('.modal-overlay').forEach(el => el.style.display = 'none')
    stopAiAnalysis()
  }

  /* ---------- Cookie 工具 ---------- */
  const cookieSecure = () => location.protocol === 'https:' ? '; Secure' : ''
  const readCookie = (name) => {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'))
    return m ? m[1] : null
  }
  const writeCookie = (name, value, maxAge) => {
    document.cookie = `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${cookieSecure()}`
  }
  const deleteCookie = (name) => {
    document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax${cookieSecure()}`
  }

  /* ---------- 主题：深色 / 浅色 ---------- */
  const THEME_COOKIE = 'infiniinbox_theme'
  const getTheme = () => document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  const applyTheme = (theme) => {
    document.documentElement.setAttribute('data-theme', theme)
    const btn = $('#theme-toggle')
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false')
  }
  const toggleTheme = () => {
    const next = getTheme() === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    if (hasCookieConsent()) writeCookie(THEME_COOKIE, next, 31536000)
  }

  /* ---------- 账号数据：保存在本地 Cookie（分片），不使用 localStorage，不上传服务器 ---------- */
  const ACC_COUNT_COOKIE = 'infiniinbox_acc_count'
  const ACC_CHUNK_PREFIX = 'infiniinbox_acc_'
  const ACC_CHUNK_MAX = 3500      // 单个 Cookie 值的最大长度（编码后）
  const ACC_TOTAL_MAX = 12000     // 所有分片合计上限，避免请求头过大触发 431
  const ACC_MAX_AGE = 2592000     // 30 天
  let emailStore = []
  const getEmailData = () => emailStore
  const setEmailData = (data) => { emailStore = data; return persistAccounts(data) }

  const toCompact = (list) => {
    const rows = list.map(a => {
      const row = [a.email || '', a.password || '', a.clientId || '', a.refreshToken || '']
      const g = String(a.group || '')
      const n = String(a.note || '')
      if (g || n) {
        const extra = {}
        if (g) extra.g = g
        if (n) extra.n = n
        row.push(extra)
      }
      return row
    })
    if (groupNames.length) return { v: 2, a: rows, g: groupNames.slice() }
    return rows
  }
  const fromCompact = (rows) => rows
    .filter(r => Array.isArray(r) && r.length >= 4 && r[0])
    .map(r => {
      const extra = (r[4] && typeof r[4] === 'object') ? r[4] : {}
      return {
        email: String(r[0]),
        password: String(r[1] ?? ''),
        clientId: String(r[2] ?? ''),
        refreshToken: String(r[3] ?? ''),
        group: typeof extra.g === 'string' ? extra.g : '',
        note: typeof extra.n === 'string' ? extra.n : ''
      }
    })

  const clearChunksFrom = (start) => {
    let i = start
    let misses = 0
    while (i < start + 300 && misses < 3) {
      if (readCookie(ACC_CHUNK_PREFIX + i) === null) misses++
      else { deleteCookie(ACC_CHUNK_PREFIX + i); misses = 0 }
      i++
    }
  }

  // 将整个账号列表编码为一个字符串，再按长度切分为多个 Cookie 分片
  const buildChunks = (list) => {
    let rows = toCompact(list)
    let encoded = encodeURIComponent(JSON.stringify(rows))
    while (rows.length > 0 && encoded.length > ACC_TOTAL_MAX) {
      rows = rows.slice(0, rows.length - 1)
      encoded = encodeURIComponent(JSON.stringify(rows))
    }
    const chunks = []
    let i = 0
    while (i < encoded.length) {
      let end = Math.min(i + ACC_CHUNK_MAX, encoded.length)
      // 不要把 %XX 转义序列切断
      if (end < encoded.length) {
        if (encoded[end - 1] === '%') end -= 1
        else if (encoded[end - 2] === '%') end -= 2
      }
      chunks.push(encoded.slice(i, end))
      i = end
    }
    return { chunks, savedCount: rows.length }
  }

  let lastPersistNotice = ''
  const persistAccounts = (list) => {
    if (!hasCookieConsent()) return ''
    try {
      const prevCount = parseInt(readCookie(ACC_COUNT_COOKIE) || '0', 10) || 0
      if (!list.length) {
        deleteCookie(ACC_COUNT_COOKIE)
        clearChunksFrom(0)
        lastPersistNotice = ''
        return ''
      }
      const { chunks, savedCount } = buildChunks(list)
      chunks.forEach((c, i) => writeCookie(ACC_CHUNK_PREFIX + i, c, ACC_MAX_AGE))
      if (prevCount > chunks.length) {
        for (let i = chunks.length; i < prevCount; i++) deleteCookie(ACC_CHUNK_PREFIX + i)
      }
      clearChunksFrom(Math.max(prevCount, chunks.length))
      writeCookie(ACC_COUNT_COOKIE, String(chunks.length), ACC_MAX_AGE)
      if (savedCount < list.length) {
        const msg = `账号较多，Cookie 已保存 ${savedCount} 个，其余 ${list.length - savedCount} 个仅在本次打开期间可用`
        lastPersistNotice = msg
        return msg
      }
      lastPersistNotice = ''
      return '' 
    } catch (e) {
      console.warn('保存账号到 Cookie 失败')
    }
    return ''
  }

  const loadAccountsFromCookies = () => {
    try {
      const count = parseInt(readCookie(ACC_COUNT_COOKIE) || '0', 10) || 0
      if (count <= 0) return { accounts: [], groups: [] }
      let encoded = ''
      for (let i = 0; i < count; i++) {
        const part = readCookie(ACC_CHUNK_PREFIX + i)
        if (part === null) return { accounts: [], groups: [] }
        encoded += part
      }
      const parsed = JSON.parse(decodeURIComponent(encoded))
      let rows = parsed
      let groups = []
      if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
        rows = Array.isArray(parsed.a) ? parsed.a : []
        groups = Array.isArray(parsed.g) ? parsed.g.filter(g => typeof g === 'string' && g.trim()).map(g => g.trim()) : []
      }
      return { accounts: Array.isArray(rows) ? fromCompact(rows) : [], groups }
    } catch (e) {
      return { accounts: [], groups: [] }
    }
  }

  // 清除旧版本遗留在浏览器里的账号数据和接口密码
  const clearLegacyStorage = () => {
    try {
      localStorage.removeItem('emailData')
      localStorage.removeItem('password')
    } catch (e) { /* 浏览器禁用存储时忽略 */ }
  }

  /* ---------- 工具函数 ---------- */
  const escapeHtml = (value) => {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
  }

  let toastTimer = null
  const showToast = (message) => {
    const toast = $('#toast')
    if (!toast) return
    toast.textContent = message
    toast.style.display = 'block'
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => toast.style.display = 'none', 2200)
  }

  const copyText = async (text, okMessage = '已复制') => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
      }
      showToast(okMessage)
    } catch (e) {
      showToast('复制失败，请手动复制')
    }
  }

  const formatDate = (value) => {
    if (!value) return ''
    const d = new Date(value)
    if (isNaN(d.getTime())) return String(value)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  const htmlToText = (html) => {
    if (!html) return ''
    try {
      const doc = new DOMParser().parseFromString(String(html), 'text/html')
      doc.querySelectorAll('script, style').forEach(el => el.remove())
      return doc.body ? doc.body.textContent || '' : ''
    } catch (e) {
      return String(html).replace(/<[^>]*>/g, ' ')
    }
  }

  // about:srcdoc inherits the parent CSP, and this meta tag keeps the mail
  // document upgrading HTTP images even if that inheritance is missing.
  const MAIL_CSP_META = '<meta http-equiv="Content-Security-Policy" content="upgrade-insecure-requests">'
  const withHttpsUpgrade = (html) => {
    const raw = String(html || '')
    if (/http-equiv\s*=\s*["']?Content-Security-Policy/i.test(raw) && /upgrade-insecure-requests/i.test(raw)) {
      return raw
    }
    if (/<head[\s>]/i.test(raw)) {
      return raw.replace(/<head([^>]*)>/i, `<head$1>${MAIL_CSP_META}`)
    }
    if (/<html[\s>]/i.test(raw)) {
      return raw.replace(/<html([^>]*)>/i, `<html$1><head>${MAIL_CSP_META}</head>`)
    }
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">${MAIL_CSP_META}</head><body>${raw}</body></html>`
  }

  /* ---------- 验证码提取 ---------- */
  const extractCode = (item) => {
    if (!item) return null
    const sources = [item.subject || '', item.text || '', htmlToText(item.html)]
    const keyword = '(?:验证码|校验码|动态码|verification code|security code|one[- ]time (?:code|password)|passcode|otp|code(?:\\s+is)?|pin)'
    for (const src of sources) {
      const text = String(src)
      const re = new RegExp(keyword + '[^0-9]{0,40}?(?<!\\d)(\\d{6})(?!\\d)', 'i')
      const m = text.match(re)
      if (m) return m[1]
      const reBefore = new RegExp('(?<!\\d)(\\d{6})(?!\\d)[^0-9]{0,30}?' + keyword, 'i')
      const m2 = text.match(reBefore)
      if (m2) return m2[1]
    }
    for (const src of sources) {
      const m = String(src).match(/(?<!\d)(\d{6})(?!\d)/)
      if (m) return m[1]
    }
    return null
  }

  const COPY_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>'

  /* ---------- 账号列表相关 ---------- */
  const getFilteredData = () => {
    const data = getEmailData()
    let indexedData = data.map((item, index) => ({ ...item, index }))
    if (state.groupFilter !== 'all') {
      indexedData = indexedData.filter(item => String(item.group || '').trim() === state.groupFilter)
    }
    if (!state.searchKeyword) return indexedData
    const kw = state.searchKeyword.toLowerCase()
    return indexedData.filter(item => {
      const group = String(item.group || '').trim()
      const groupLabel = group || '未分组'
      return String(item.email || '').toLowerCase().includes(kw)
        || String(item.note || '').toLowerCase().includes(kw)
        || groupLabel.toLowerCase().includes(kw)
    })
  }

  const formatRefreshToken = (token) => {
    if (!token || token.length <= 16) return token || ''
    return `${token.slice(0, 6)}...${token.slice(-10)}`
  }

  const updateCounts = () => {
    const total = getEmailData().length
    const count = $('#account-count')
    if (count) count.textContent = `${total} 个账号`
    const bar = $('#selection-bar')
    if (bar) {
      bar.hidden = state.selectedItems.length === 0
      $('#selection-count').textContent = `已选 ${state.selectedItems.length} 个`
    }
  }

  const renderTable = () => {
    const tbody = $('#email-table tbody')
    const all = getEmailData()
    const filtered = getFilteredData()
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.itemsPerPage))
    if (state.currentPage > totalPages) state.currentPage = totalPages
    const start = (state.currentPage - 1) * state.itemsPerPage
    const pageData = filtered.slice(start, start + state.itemsPerPage)

    const emptyState = $('#empty-state')
    const tableWrap = $('#account-table-wrap')
    const pager = $('#account-pagination')
    const isEmpty = all.length === 0
    emptyState.hidden = !isEmpty
    tableWrap.hidden = isEmpty
    pager.hidden = isEmpty
    updateCounts()

    if (isEmpty) {
      tbody.innerHTML = ''
      return
    }

    if (pageData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" class="empty">没有匹配的账号</td></tr>'
      updateSelectAllState()
      return
    }

    tbody.innerHTML = pageData.map((item) => {
      const selected = state.selectedItems.includes(String(item.index))
      const initial = escapeHtml(String(item.email || '?').trim().charAt(0) || '?')
      return `
        <tr data-index="${item.index}" class="${selected ? 'is-selected' : ''} account-row">
          <td class="check-col">
            <input type="checkbox" data-index="${item.index}" aria-label="选择账号" ${selected ? 'checked' : ''}>
          </td>
          <td class="account-zone">
            <div class="account-cell">
              <span class="avatar">${initial}</span>
              <span class="account-main">
                <span class="account-title">
                  <span class="account-email" title="${escapeHtml(item.email)}">${escapeHtml(item.email)}</span>
                  ${item.group ? `<span class="group-badge" title="分组：${escapeHtml(item.group)}">${escapeHtml(item.group)}</span>` : ''}
                </span>
                <span class="account-sub">
                  ${item.note ? `<button type="button" class="note-text" data-action="edit-meta" title="${escapeHtml(item.note)}">${escapeHtml(item.note)}</button>` : `<button type="button" class="note-text note-empty" data-action="edit-meta" title="添加备注">添加备注</button>`}
                </span>
                <span class="account-creds">
                  <span class="mono cred-id" title="Client ID：${escapeHtml(item.clientId)}">${escapeHtml(item.clientId)}</span>
                  <span class="cred-sep" aria-hidden="true">·</span>
                  <span class="token-cell">
                    <span class="mono" title="点击复制图标可复制完整 Refresh Token">${escapeHtml(formatRefreshToken(item.refreshToken))}</span>
                    <button class="copy-mini" data-action="copy-token" title="复制 Refresh Token" aria-label="复制 Refresh Token">${COPY_ICON}</button>
                  </span>
                </span>
              </span>
            </div>
          </td>
          <td class="col-actions">
            <div class="actions">
              <button class="btn btn-sm" data-action="inbox">收件箱</button>
              <button class="btn btn-sm" data-action="junk">垃圾箱</button>
              <button class="btn btn-sm" data-action="refresh" title="刷新此账号的 Refresh Token">刷新 Token</button>
              <button class="btn btn-sm" data-action="edit-meta" title="编辑备注与分组">备注/分组</button>
              <button class="btn btn-sm btn-danger-ghost" data-action="delete">删除</button>
            </div>
          </td>
        </tr>
      `
    }).join('')

    updateSelectAllState()
  }

  const updateSelectAllState = () => {
    const selectAll = $('#select-all')
    if (!selectAll) return

    const filteredIndexes = getFilteredData().map(item => String(item.index))
    const selectedCount = filteredIndexes.filter(index => state.selectedItems.includes(index)).length

    selectAll.checked = filteredIndexes.length > 0 && selectedCount === filteredIndexes.length
    selectAll.indeterminate = selectedCount > 0 && selectedCount < filteredIndexes.length
  }

  const renderPagination = () => {
    const filtered = getFilteredData()
    const total = filtered.length
    const totalPages = Math.ceil(total / state.itemsPerPage)
    const info = $('#pagination-info')
    const btns = $('#pagination-btns')

    info.textContent = state.searchKeyword ? `匹配 ${total} 条 / 共 ${getEmailData().length} 条` : `共 ${total} 条`

    if (totalPages <= 1) {
      btns.innerHTML = ''
      return
    }

    let html = `<button ${state.currentPage <= 1 ? 'disabled' : ''} data-page="${state.currentPage - 1}">‹</button>`

    for (let i = 1; i <= totalPages; i++) {
      html += `<button class="${i === state.currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`
    }

    html += `<button ${state.currentPage >= totalPages ? 'disabled' : ''} data-page="${state.currentPage + 1}">›</button>`

    btns.innerHTML = html
  }

  const render = () => {
    renderGroupBar()
    renderTable()
    renderPagination()
  }

  /* ---------- 账号操作 ---------- */
  const deleteEmail = (index) => {
    const data = getEmailData()
    data.splice(index, 1)
    setEmailData(data)
    state.emailData = data
    state.selectedItems = []
    render()
    showToast('已移除账号')
  }

  const batchDelete = () => {
    if (state.selectedItems.length === 0) {
      showToast('请先选择要删除的账号')
      return
    }

    $('#delete-confirm-count').textContent = state.selectedItems.length
    openModal('delete-confirm-modal')
  }

  const executeBatchDelete = () => {
    const selectedIndexes = new Set(state.selectedItems.map(Number))
    const data = getEmailData().filter((item, index) => !selectedIndexes.has(index))
    setEmailData(data)
    state.emailData = data
    state.selectedItems = []
    closeModal('delete-confirm-modal')
    render()
    showToast('删除成功')
  }

  const refreshMicrosoftToken = async (mail) => {
    const tokenResponse = await fetch(CONFIG.REFRESH_TOKEN_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: mail.clientId,
        refresh_token: mail.refreshToken
      })
    })

    if (!tokenResponse.ok) {
      const errorData = await tokenResponse.json().catch(() => ({}))
      const error = new Error(errorData.error || `请求失败: ${tokenResponse.status}`)
      error.status = tokenResponse.status
      throw error
    }

    const data = await tokenResponse.json()
    return data.refresh_token || mail.refreshToken
  }

  const refreshSingleToken = async (index, btn) => {
    const item = getEmailData()[index]
    if (!item) return
    if (btn) { btn.disabled = true; btn.textContent = '刷新中…' }
    try {
      item.refreshToken = await refreshMicrosoftToken(item)
      setEmailData(getEmailData())
      state.emailData = getEmailData()
      render()
      showToast('Token 已刷新')
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = '刷新 Token' }
      showToast(`刷新失败: ${err.message || '未知错误'}`)
    }
  }

  const batchRefreshTokens = async () => {
    if (state.selectedItems.length === 0) {
      showToast('请先选择要刷新 Token 的账号')
      return
    }

    $('#refresh-token-count').textContent = state.selectedItems.length
    openModal('refresh-token-modal')
  }

  const executeBatchRefreshTokens = async () => {
    if (state.selectedItems.length === 0) {
      closeModal('refresh-token-modal')
      showToast('请先选择要刷新 Token 的账号')
      return
    }

    closeModal('refresh-token-modal')
    showLoading()
    const data = getEmailData()
    let successCount = 0
    let failCount = 0

    const selectedIndexes = new Set(state.selectedItems.map(Number))

    for (const [index, item] of data.entries()) {
      if (!selectedIndexes.has(index)) continue

      try {
        item.refreshToken = await refreshMicrosoftToken(item)
        successCount++
      } catch (err) {
        failCount++
        console.error('刷新 Token 失败:', err && err.message)
      }
    }

    setEmailData(data)
    state.emailData = data
    render()
    hideLoading()

    if (failCount > 0) {
      showToast(`刷新完成，成功 ${successCount} 个，失败 ${failCount} 个`)
    } else {
      showToast(`刷新成功，共 ${successCount} 个`)
    }
  }

  /* ---------- 导出 ---------- */
  const exportAccounts = () => {
    const data = getEmailData()
    if (data.length === 0) {
      showToast('没有可导出的账号')
      return
    }
    const selected = new Set(state.selectedItems.map(Number))
    const list = selected.size > 0 ? data.filter((_, i) => selected.has(i)) : data
    const delimiter = ($('#import-delimiter').value || '----').trim() || '----'
    const text = list.map(item => [item.email, item.password, item.clientId, item.refreshToken].join(delimiter)).join('\n') + '\n'
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'mailbox-accounts.txt'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast(`已导出 ${list.length} 个账号`)
  }

  /* ---------- 导入 ---------- */
  const setImportTab = (tab) => {
    state.importTab = tab
    $$('[data-import-tab]').forEach(b => b.classList.toggle('active', b.dataset.importTab === tab))
    $('#import-pane-paste').hidden = tab !== 'paste'
    $('#import-pane-file').hidden = tab !== 'file'
  }

  const parseAccounts = (text, delimiter) => {
    const result = []
    String(text || '').split(/\r?\n/).forEach(line => {
      if (!line.trim()) return
      const fields = line.split(delimiter)
      if (fields.length >= 4) {
        const [email, password, clientId, ...rest] = fields.map(s => s.trim())
        // refresh_token 本身可能包含分隔符，剩余部分重新拼接
        const refreshToken = rest.join(delimiter).trim()
        if (email && password && clientId && refreshToken) {
          result.push({ email, password, clientId, refreshToken })
        }
      }
    })
    return result
  }

  const finishImport = (accounts) => {
    if (accounts.length === 0) {
      showToast('没有识别到有效账号，请检查格式和分隔符')
      return
    }
    const data = getEmailData()
    const importGroup = normalizeGroup($('#import-group') ? $('#import-group').value : '')
    if (importGroup) ensureGroup(importGroup)
    const existing = new Set(data.map(item => String(item.email).toLowerCase()))
    let added = 0
    let skipped = 0
    accounts.forEach(acc => {
      const key = acc.email.toLowerCase()
      if (existing.has(key)) { skipped++; return }
      existing.add(key)
      data.push({ ...acc, group: importGroup, note: '' })
      added++
    })
    const notice = setEmailData(data) || ''
    state.emailData = data
    closeModal('import-modal')
    $('#import-text').value = ''
    $('#import-file').value = ''
    $('#file-info').textContent = ''
    render()
    const base = skipped > 0 ? `导入成功 ${added} 条，跳过重复 ${skipped} 条` : `导入成功，共 ${added} 条`
    showToast(notice ? `${base}。${notice}` : base)
  }

  const importEmails = () => {
    const delimiter = $('#import-delimiter').value.trim()
    if (!delimiter) {
      showToast('请输入分隔符')
      return
    }

    if (state.importTab === 'paste') {
      const text = $('#import-text').value
      if (!text.trim()) {
        showToast('请粘贴账号内容')
        return
      }
      finishImport(parseAccounts(text, delimiter))
      return
    }

    const fileInput = $('#import-file')
    if (!fileInput.files.length) {
      showToast('请选择文件')
      return
    }

    const reader = new FileReader()
    reader.onload = (e) => finishImport(parseAccounts(e.target.result, delimiter))
    reader.readAsText(fileInput.files[0])
  }

  /* ---------- 邮件列表 ---------- */
  const currentAccount = () => {
    if (state.currentAccountIndex === null) return null
    return getEmailData()[state.currentAccountIndex] || null
  }

  const updateMailHeader = () => {
    const acc = currentAccount()
    $('#mail-account-title').textContent = acc ? acc.email : '邮件'
    $$('.seg-btn[data-mailbox]').forEach(b => b.classList.toggle('active', b.dataset.mailbox === state.currentMailbox))
    $('#mail-clear-btn').textContent = state.currentMailbox === 'Junk' ? '清空垃圾箱' : '清空收件箱'
  }

  const openMailbox = (index, mailbox) => {
    state.currentAccountIndex = index
    state.currentMailbox = mailbox
    state.currentMailPage = 1
    loadMailList()
  }

  const loadMailList = () => {
    const acc = currentAccount()
    if (!acc) return
    const mailbox = state.currentMailbox
    showLoading()
    const apiUrl = `${CONFIG.API_BASE}?refresh_token=${encodeURIComponent(acc.refreshToken)}&client_id=${encodeURIComponent(acc.clientId)}&email=${encodeURIComponent(acc.email)}&mailbox=${encodeURIComponent(mailbox)}&response_type=json`

    fetch(apiUrl)
      .then(r => {
        if (!r.ok) {
          return r.json().catch(() => ({})).then(d => {
            if (d && d.error === 'Nothing to fetch') return []
            throw new Error((d && (d.error || d.details)) || `请求失败: ${r.status}`)
          })
        }
        return r.json()
      })
      .then(d => {
        let list = Array.isArray(d) ? d : (d ? [d] : [])
        list = list.filter(Boolean)
        // 最新邮件排在前面
        list.sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0))
        state.mailData = list
        state.currentMailPage = 1
        showMailSection()
        updateMailHeader()
        renderMailTable()
      })
      .catch(err => {
        showToast(err.message || '加载失败')
      })
      .finally(() => hideLoading())
  }

  const showMailSection = () => {
    $$('.section').forEach(s => s.classList.remove('active'))
    $('#mail-section').classList.add('active')
    window.scrollTo({ top: 0 })
  }

  const showAccountSection = () => {
    $$('.section').forEach(s => s.classList.remove('active'))
    $('#account-section').classList.add('active')
    state.mailData = []
    state.currentMailPage = 1
  }

  const renderMailTable = () => {
    const tbody = $('#mail-table tbody')
    const total = state.mailData.length
    const start = (state.currentMailPage - 1) * CONFIG.MAIL_ITEMS_PER_PAGE
    const pageData = state.mailData.slice(start, start + CONFIG.MAIL_ITEMS_PER_PAGE)
    $('#mail-pagination-info').textContent = `共 ${total} 封`

    if (total === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty">${state.currentMailbox === 'Junk' ? '垃圾箱' : '收件箱'}暂无邮件</td></tr>`
      renderMailPagination()
      return
    }

    tbody.innerHTML = pageData.map((item, i) => {
      const code = extractCode(item)
      return `
      <tr data-mail-index="${start + i}">
        <td class="col-sender"><span class="mail-sender" title="${escapeHtml(item.send)}">${escapeHtml(item.send || '(未知发件人)')}</span></td>
        <td><span class="mail-subject" title="${escapeHtml(item.subject)}">${escapeHtml(item.subject || '(无主题)')}</span></td>
        <td class="col-code">${code ? `<button class="code-badge" data-action="copy-code" data-code="${code}" title="点击复制验证码">${code}${COPY_ICON}</button>` : '<span class="code-none">—</span>'}</td>
        <td class="col-date"><span class="mail-date">${escapeHtml(formatDate(item.date))}</span></td>
        <td class="col-actions"><div class="actions"><button class="btn btn-sm" data-action="view">查看</button> <button class="btn btn-sm" data-action="ai">AI 解读</button></div></td>
      </tr>
    `
    }).join('')

    renderMailPagination()
  }

  const renderMailPagination = () => {
    const totalPages = Math.ceil(state.mailData.length / CONFIG.MAIL_ITEMS_PER_PAGE)
    const btns = $('#mail-pagination-btns')

    if (totalPages <= 1) {
      btns.innerHTML = ''
      return
    }

    let html = `<button ${state.currentMailPage <= 1 ? 'disabled' : ''} data-page="${state.currentMailPage - 1}">‹</button>`

    for (let i = 1; i <= totalPages; i++) {
      html += `<button class="${i === state.currentMailPage ? 'active' : ''}" data-page="${i}">${i}</button>`
    }

    html += `<button ${state.currentMailPage >= totalPages ? 'disabled' : ''} data-page="${state.currentMailPage + 1}">›</button>`

    btns.innerHTML = html
  }

  const viewMailDetail = (index) => {
    const item = state.mailData[index]
    if (!item) return
    state.currentMailIndex = index

    $('#mail-modal-title').textContent = item.subject || '(无主题)'
    $('#mail-modal-sender').textContent = item.send || '(未知发件人)'
    $('#mail-modal-date').textContent = formatDate(item.date)

    const code = extractCode(item)
    const banner = $('#mail-code-banner')
    banner.hidden = !code
    if (code) {
      $('#mail-code-value').textContent = code
      $('#mail-code-copy').dataset.code = code
    }

    const content = $('#mail-modal-content')
    content.replaceChildren()

    if (item.html) {
      // 用 sandbox iframe 隔离渲染邮件 HTML（不允许脚本执行），阻止邮件内容影响页面
      const iframe = document.createElement('iframe')
      iframe.setAttribute('sandbox', '')
      iframe.setAttribute('referrerpolicy', 'no-referrer')
      iframe.srcdoc = withHttpsUpgrade(item.html)
      content.appendChild(iframe)
    } else {
      const pre = document.createElement('pre')
      pre.textContent = item.text || '(无内容)'
      pre.style.cssText = 'white-space:pre-wrap;word-wrap:break-word;margin:0;'
      content.appendChild(pre)
    }

    openModal('mail-modal')
  }

  /* ---------- 清空邮箱 ---------- */
  const askClearMailbox = () => {
    if (!currentAccount()) return
    const name = state.currentMailbox === 'Junk' ? '垃圾箱' : '收件箱'
    $('#clear-mail-title').textContent = `确认清空${name}`
    $('#clear-mail-text').textContent = `确定清空 ${currentAccount().email} 的${name}中的全部邮件？`
    openModal('clear-mail-modal')
  }

  const executeClearMailbox = async () => {
    const acc = currentAccount()
    closeModal('clear-mail-modal')
    if (!acc) return
    showLoading()
    const endpoint = state.currentMailbox === 'Junk' ? CONFIG.CLEAR_JUNK_API : CONFIG.CLEAR_INBOX_API
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refresh_token: acc.refreshToken,
          client_id: acc.clientId,
          email: acc.email
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.details || `请求失败: ${res.status}`)
      hideLoading()
      showToast(data.message === 'No Inbox emails found.' || data.message === 'No junk emails found.' ? '没有需要清理的邮件' : '清空完成')
      loadMailList()
    } catch (err) {
      hideLoading()
      showToast(`清空失败: ${err.message || '未知错误'}`)
    }
  }

  /* ---------- AI 解读 ---------- */
  const setAiStatus = (message) => {
    const status = $('#ai-status')
    if (status) {
      status.textContent = message
      status.classList.remove('thinking')
    }
  }

  const setAiThinking = (message) => {
    const status = $('#ai-status')
    if (status) {
      status.textContent = message
      status.classList.add('thinking')
    }
  }

  const appendAiThinking = (content) => {
    const thinking = $('#ai-thinking')
    if (!thinking || !content) return
    thinking.classList.add('active')
    thinking.textContent += content
    thinking.scrollTop = thinking.scrollHeight
  }

  let aiAccumulatedContent = ''

  const setAiSummary = (content, append = false) => {
    const summary = $('#ai-summary')
    if (!summary) return

    if (append) {
      aiAccumulatedContent += content
      summary.textContent = aiAccumulatedContent
    } else {
      aiAccumulatedContent = content
      summary.textContent = content
      if (window.marked && typeof marked.parse === 'function') {
        // AI 输出按 Markdown 渲染前先转义 HTML，避免注入
        summary.innerHTML = marked.parse(escapeHtml(aiAccumulatedContent))
      }
    }
    summary.scrollTop = summary.scrollHeight
  }

  const analyzeMailWithAI = async (index) => {
    const item = state.mailData[index]
    if (!item) return

    openModal('ai-modal')

    setAiStatus('正在连接 AI 解读服务...')
    const thinking = $('#ai-thinking')
    if (thinking) {
      thinking.classList.remove('active')
      thinking.textContent = ''
    }
    setAiSummary('准备生成摘要...')

    if (aiController) {
      aiController.abort()
    }
    aiController = new AbortController()

    const prompt = `请分析以下邮件内容，提取关键信息并用中文总结：

发件人：${item.send}
主题：${item.subject}
日期：${item.date}
内容：
${item.text || htmlToText(item.html) || '(无内容)'}

请分析：
1. 邮件类型（验证码、营销、通知等）
2. 关键信息提取
3. 是否需要回复或处理`

    try {
      const response = await fetch(CONFIG.AI_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: prompt }] }),
        signal: aiController.signal
      })

      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err.error || `请求失败: ${response.status}`)
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })

        const lines = buffer.split('\n')
        buffer = lines.pop()

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6)
            if (data === '[DONE]') continue

            try {
              const parsed = JSON.parse(data)
              const delta = parsed.choices?.[0]?.delta

              if (delta?.reasoning) {
                setAiThinking('AI 正在思考...')
                appendAiThinking(delta.reasoning)
              }

              if (delta?.content) {
                setAiSummary(delta.content, true)
              }
            } catch (e) {
              // 忽略解析错误
            }
          }
        }
      }

      // 流结束后渲染 Markdown
      if (aiAccumulatedContent) setAiSummary(aiAccumulatedContent, false)
      setAiStatus('解读完成')
    } catch (err) {
      if (err.name === 'AbortError') {
        setAiSummary('已停止')
        setAiStatus('已停止')
      } else {
        setAiSummary(`错误: ${err.message}`)
        setAiStatus('解读失败')
      }
    }
  }

  const stopAiAnalysis = () => {
    if (aiController) {
      aiController.abort()
      aiController = null
    }
  }

  /* ---------- 文件上传拖拽 ---------- */
  const initUpload = () => {
    const box = $('#upload-box')
    const input = $('#import-file')
    const info = $('#file-info')

    box.addEventListener('click', () => input.click())

    input.addEventListener('change', () => {
      if (input.files[0]) {
        info.textContent = input.files[0].name
      }
    })

    box.addEventListener('dragover', e => {
      e.preventDefault()
      box.classList.add('dragover')
    })

    box.addEventListener('dragleave', () => {
      box.classList.remove('dragover')
    })

    box.addEventListener('drop', e => {
      e.preventDefault()
      box.classList.remove('dragover')
      if (e.dataTransfer.files[0]) {
        input.files = e.dataTransfer.files
        info.textContent = e.dataTransfer.files[0].name
      }
    })
  }

  /* ---------- 事件绑定 ---------- */
  const bindEvents = () => {
    $('#theme-toggle').addEventListener('click', toggleTheme)
    $('#cookie-accept').addEventListener('click', acceptCookies)
    $('#cookie-decline').addEventListener('click', declineCookies)
    $('#cookie-settings').addEventListener('click', showCookieBanner)

    $('#group-pills').addEventListener('click', e => {
      const manage = e.target.closest('[data-manage-group]')
      if (manage) { openManageGroup(manage.dataset.manageGroup); return }
      if (e.target.closest('#group-create-btn')) { openCreateGroup(); return }
      const pill = e.target.closest('.group-pill[data-group]')
      if (!pill) return
      state.groupFilter = pill.dataset.group
      state.currentPage = 1
      state.selectedItems = []
      render()
    })

    $('#group-create-save').addEventListener('click', saveCreateGroup)
    $('#group-create-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCreateGroup() } })
    $('#group-rename-save').addEventListener('click', saveRenameGroup)
    $('#group-rename-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveRenameGroup() } })
    $('#group-delete-btn').addEventListener('click', deleteManagingGroup)

    $('#account-edit-save').addEventListener('click', saveAccountEdit)
    $('#account-edit-group').addEventListener('change', e => {
      const isNew = e.target.value === NEW_GROUP_VALUE
      $('#account-edit-new-wrap').hidden = !isNew
      if (isNew) setTimeout(() => $('#account-edit-new-group').focus(), 30)
    })
    ;['#account-edit-note', '#account-edit-new-group'].forEach(sel => {
      $(sel).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveAccountEdit() } })
    })

    $('#search-input').addEventListener('input', e => {
      state.searchKeyword = e.target.value.trim()
      state.currentPage = 1
      render()
    })

    const handleToolbarAction = (action) => {
      switch (action) {
        case 'import':
          openModal('import-modal')
          if (state.importTab === 'paste') setTimeout(() => $('#import-text').focus(), 50)
          break
        case 'refresh-token':
          batchRefreshTokens()
          break
        case 'export':
          exportAccounts()
          break
        case 'delete':
          batchDelete()
          break
      }
    }

    $('#toolbar').addEventListener('click', e => {
      const btn = e.target.closest('[data-action]')
      if (btn) handleToolbarAction(btn.dataset.action)
    })

    $('#empty-import').addEventListener('click', () => handleToolbarAction('import'))

    $('#clear-selection').addEventListener('click', () => {
      state.selectedItems = []
      render()
    })

    $$('[data-import-tab]').forEach(b => b.addEventListener('click', () => setImportTab(b.dataset.importTab)))

    $('#email-table tbody').addEventListener('click', e => {
      const btn = e.target.closest('button[data-action]')
      if (!btn) return

      const action = btn.dataset.action
      const tr = btn.closest('tr')
      const index = parseInt(tr.dataset.index, 10)
      const item = state.emailData[index]
      if (!item) return

      switch (action) {
        case 'inbox':
          openMailbox(index, 'INBOX')
          break
        case 'junk':
          openMailbox(index, 'Junk')
          break
        case 'refresh':
          refreshSingleToken(index, btn)
          break
        case 'edit-meta':
          openAccountEdit(index)
          break
        case 'copy-token':
          copyText(item.refreshToken || '', 'Refresh Token 已复制')
          break
        case 'delete':
          deleteEmail(index)
          break
      }
    })

    $('#select-all').addEventListener('change', e => {
      const filteredIndexes = getFilteredData().map(item => String(item.index))

      if (e.target.checked) {
        state.selectedItems = [...new Set([...state.selectedItems, ...filteredIndexes])]
      } else {
        state.selectedItems = state.selectedItems.filter(index => !filteredIndexes.includes(index))
      }

      render()
    })

    $('#email-table tbody').addEventListener('change', e => {
      if (e.target.type !== 'checkbox') return

      if (e.target.checked) {
        state.selectedItems = [...new Set([...state.selectedItems, e.target.dataset.index])]
      } else {
        state.selectedItems = state.selectedItems.filter(index => index !== e.target.dataset.index)
      }

      const tr = e.target.closest('tr')
      if (tr) tr.classList.toggle('is-selected', e.target.checked)
      updateSelectAllState()
      updateCounts()
    })

    $('#pagination-btns').addEventListener('click', e => {
      const btn = e.target.closest('button[data-page]')
      if (btn && !btn.disabled) {
        state.currentPage = parseInt(btn.dataset.page, 10)
        render()
      }
    })

    $('#per-page').addEventListener('change', e => {
      state.itemsPerPage = parseInt(e.target.value, 10)
      state.currentPage = 1
      render()
    })

    $('#mail-table tbody').addEventListener('click', e => {
      const btn = e.target.closest('button[data-action]')
      if (!btn) return
      const tr = btn.closest('tr')
      const globalIndex = parseInt(tr.dataset.mailIndex, 10)

      if (btn.dataset.action === 'view') {
        viewMailDetail(globalIndex)
      } else if (btn.dataset.action === 'ai') {
        analyzeMailWithAI(globalIndex)
      } else if (btn.dataset.action === 'copy-code') {
        copyText(btn.dataset.code, `验证码 ${btn.dataset.code} 已复制`)
      }
    })

    $('#mail-pagination-btns').addEventListener('click', e => {
      const btn = e.target.closest('button[data-page]')
      if (btn && !btn.disabled) {
        state.currentMailPage = parseInt(btn.dataset.page, 10)
        renderMailTable()
      }
    })

    $$('.seg-btn[data-mailbox]').forEach(b => b.addEventListener('click', () => {
      if (state.currentMailbox === b.dataset.mailbox) return
      state.currentMailbox = b.dataset.mailbox
      updateMailHeader()
      loadMailList()
    }))

    $('#mail-refresh-btn').addEventListener('click', () => loadMailList())
    $('#mail-clear-btn').addEventListener('click', askClearMailbox)
    $('#clear-mail-cancel').addEventListener('click', () => closeModal('clear-mail-modal'))
    $('#clear-mail-submit').addEventListener('click', executeClearMailbox)

    $('#mail-code-copy').addEventListener('click', e => {
      const code = e.currentTarget.dataset.code
      if (code) copyText(code, `验证码 ${code} 已复制`)
    })
    $('#mail-modal-ai').addEventListener('click', () => {
      if (state.currentMailIndex !== null) analyzeMailWithAI(state.currentMailIndex)
    })

    $('#back-btn').addEventListener('click', showAccountSection)

    $('#ai-close').addEventListener('click', () => {
      stopAiAnalysis()
      closeModal('ai-modal')
    })
    $('#ai-stop').addEventListener('click', () => stopAiAnalysis())

    $('#refresh-token-cancel').addEventListener('click', () => closeModal('refresh-token-modal'))
    $('#refresh-token-confirm').addEventListener('click', executeBatchRefreshTokens)

    $('#delete-confirm-cancel').addEventListener('click', () => closeModal('delete-confirm-modal'))
    $('#delete-confirm-submit').addEventListener('click', executeBatchDelete)

    $('#import-confirm').addEventListener('click', importEmails)

    $$('[data-close]').forEach(btn => btn.addEventListener('click', () => {
      const overlay = btn.closest('.modal-overlay')
      if (overlay) overlay.style.display = 'none'
    }))

    $$('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', e => {
        if (e.target === overlay) overlay.style.display = 'none'
      })
    })

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') $$('.modal-overlay').forEach(el => el.style.display = 'none')
    })
  }

  /* ---------- Cookie 同意（首次访问询问） ---------- */
  const CONSENT_COOKIE = 'infiniinbox_cookie_consent'
  const DISMISS_KEY = 'infiniinbox_cookie_dismissed'
  const hasCookieConsent = () => readCookie(CONSENT_COOKIE) === 'accepted'
  const wasDismissedThisSession = () => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1' } catch (e) { return false }
  }
  const setDismissedThisSession = (on) => {
    try {
      if (on) sessionStorage.setItem(DISMISS_KEY, '1')
      else sessionStorage.removeItem(DISMISS_KEY)
    } catch (e) { /* 忽略 */ }
  }

  const deleteAllInfiniCookies = () => {
    const names = document.cookie.split(';').map(c => c.trim().split('=')[0]).filter(n => n.startsWith('infiniinbox_'))
    names.forEach(n => deleteCookie(n))
    // 兜底：确保已知名称全部清除
    ;[CONSENT_COOKIE, THEME_COOKIE, ACC_COUNT_COOKIE].forEach(n => deleteCookie(n))
    clearChunksFrom(0)
  }

  const updateConsentUI = () => {
    const ok = hasCookieConsent()
    const badge = $('#cookie-settings')
    const text = $('#cookie-badge-text')
    if (badge && text) {
      text.textContent = ok ? '本地 Cookie 保存' : '仅本次会话 · 点此设置 Cookie'
      badge.classList.toggle('pill-ok', ok)
      badge.classList.toggle('pill-muted', !ok)
      badge.title = ok ? '账号记录保存在本地 Cookie。点击可更改 Cookie 设置' : '当前不使用 Cookie。点击可设置 Cookie'
    }
    const emptyText = $('#empty-storage-text')
    if (emptyText) emptyText.textContent = ok ? '账号记录仅保存在本浏览器的 Cookie 中，不上传服务器。' : '未启用 Cookie 时，账号记录仅在本次会话中保留，刷新后不会保留。'
    const footer = $('#footer-storage-text')
    if (footer) footer.textContent = ok ? '账号记录仅保存在本地 Cookie，不上传服务器' : '未启用 Cookie，账号记录仅在本次会话中保留'
  }

  const showCookieBanner = () => {
    const b = $('#cookie-banner')
    if (b) b.hidden = false
    document.body.classList.add('cookie-banner-open')
  }
  const hideCookieBanner = () => {
    const b = $('#cookie-banner')
    if (b) b.hidden = true
    document.body.classList.remove('cookie-banner-open')
  }

  const acceptCookies = () => {
    writeCookie(CONSENT_COOKIE, 'accepted', 31536000)
    setDismissedThisSession(false)
    writeCookie(THEME_COOKIE, getTheme(), 31536000)
    // 兼容此前已保存的账号 Cookie：当前列表为空时先恢复
    if (!getEmailData().length) {
      const saved = loadAccountsFromCookies()
      if (saved.accounts.length) { emailStore = saved.accounts; state.emailData = saved.accounts }
      if (saved.groups.length) groupNames = saved.groups
      render()
    }
    const notice = persistAccounts(getEmailData()) || ''
    hideCookieBanner()
    updateConsentUI()
    showToast(notice ? `已启用 Cookie。${notice}` : '已启用 Cookie，主题和账号记录将保存在本地')
  }

  const declineCookies = () => {
    deleteAllInfiniCookies()
    setDismissedThisSession(true)
    hideCookieBanner()
    updateConsentUI()
    showToast('未使用 Cookie，账号记录仅在本次会话中保留')
  }

  const initCookieConsent = () => {
    updateConsentUI()
    if (!hasCookieConsent() && !wasDismissedThisSession()) showCookieBanner()
    else hideCookieBanner()
  }

  /* ---------- 分组与备注 ---------- */
  let groupNames = []          // 用户创建的分组名称（即使暂时没有账号也保留）
  const NEW_GROUP_VALUE = '__new__'

  const normalizeGroup = (name) => String(name ?? '').trim().slice(0, 30)
  const allGroups = () => {
    const set = []
    groupNames.forEach(g => { if (g && !set.includes(g)) set.push(g) })
    getEmailData().forEach(a => { const g = normalizeGroup(a.group); if (g && !set.includes(g)) set.push(g) })
    return set
  }
  const ensureGroup = (name) => {
    const g = normalizeGroup(name)
    if (g && !groupNames.includes(g)) groupNames.push(g)
    return g
  }
  const groupOptionsHtml = (selected, withNew = false) => {
    const opts = [`<option value=""${selected === '' ? ' selected' : ''}>未分组</option>`]
    allGroups().forEach(g => opts.push(`<option value="${escapeHtml(g)}"${g === selected ? ' selected' : ''}>${escapeHtml(g)}</option>`))
    if (withNew) opts.push(`<option value="${NEW_GROUP_VALUE}">+ 新建分组…</option>`)
    return opts.join('')
  }
  const refreshGroupSelects = () => {
    const imp = $('#import-group')
    if (imp) {
      const cur = imp.value
      imp.innerHTML = groupOptionsHtml(allGroups().includes(cur) ? cur : '')
    }
  }

  const renderGroupBar = () => {
    const bar = $('#group-bar')
    const wrap = $('#group-pills')
    if (!bar || !wrap) return
    const data = getEmailData()
    const groups = allGroups()
    if (data.length === 0 && groups.length === 0) { bar.hidden = true; wrap.innerHTML = ''; return }
    bar.hidden = false
    const ungrouped = data.filter(a => !normalizeGroup(a.group)).length
    if (state.groupFilter !== 'all' && state.groupFilter !== '' && !groups.includes(state.groupFilter)) state.groupFilter = 'all'
    if (state.groupFilter === '' && ungrouped === 0) state.groupFilter = 'all'
    const pill = (value, label, count, extra = '') =>
      `<button type="button" class="group-pill${state.groupFilter === value ? ' active' : ''}" data-group="${escapeHtml(value)}" role="tab" aria-selected="${state.groupFilter === value}">${escapeHtml(label)} <span class="group-count">${count}</span>${extra}</button>`
    let html = pill('all', '全部', data.length)
    if (ungrouped > 0) html += pill('', '未分组', ungrouped)
    groups.forEach(g => {
      const n = data.filter(a => normalizeGroup(a.group) === g).length
      const manage = state.groupFilter === g
        ? `<span class="group-manage" data-manage-group="${escapeHtml(g)}" title="重命名或删除分组" role="button" aria-label="管理分组"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></span>`
        : ''
      html += pill(g, g, n, manage)
    })
    html += `<button type="button" class="group-pill group-new" id="group-create-btn">+ 新建分组</button>`
    wrap.innerHTML = html
    refreshGroupSelects()
  }

  const openCreateGroup = () => {
    $('#group-create-name').value = ''
    openModal('group-create-modal')
    setTimeout(() => $('#group-create-name').focus(), 50)
  }
  const saveCreateGroup = () => {
    const name = normalizeGroup($('#group-create-name').value)
    if (!name) { showToast('请输入分组名称'); return }
    if (name === '未分组' || name === '全部') { showToast('该名称不可用'); return }
    if (allGroups().includes(name)) { showToast('分组已存在'); return }
    groupNames.push(name)
    persistAccounts(getEmailData())
    state.groupFilter = name
    state.currentPage = 1
    closeModal('group-create-modal')
    render()
    showToast(`已创建分组「${name}」`)
  }

  let managingGroup = null
  const openManageGroup = (name) => {
    managingGroup = name
    $('#group-manage-title').textContent = `管理分组「${name}」`
    $('#group-rename-name').value = name
    $('#group-delete-btn').textContent = '删除分组'
    $('#group-delete-btn').dataset.confirm = ''
    openModal('group-manage-modal')
    setTimeout(() => $('#group-rename-name').focus(), 50)
  }
  const saveRenameGroup = () => {
    if (!managingGroup) return
    const name = normalizeGroup($('#group-rename-name').value)
    if (!name) { showToast('请输入分组名称'); return }
    if (name === '未分组' || name === '全部') { showToast('该名称不可用'); return }
    if (name !== managingGroup && allGroups().includes(name)) { showToast('分组已存在'); return }
    const old = managingGroup
    groupNames = groupNames.map(g => g === old ? name : g)
    if (!groupNames.includes(name)) groupNames.push(name)
    getEmailData().forEach(a => { if (normalizeGroup(a.group) === old) a.group = name })
    persistAccounts(getEmailData())
    if (state.groupFilter === old) state.groupFilter = name
    managingGroup = null
    closeModal('group-manage-modal')
    render()
    showToast(name === old ? '分组未更改' : `已重命名为「${name}」`)
  }
  const deleteManagingGroup = () => {
    if (!managingGroup) return
    const btn = $('#group-delete-btn')
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1'
      btn.textContent = '再次点击确认删除'
      return
    }
    const old = managingGroup
    let moved = 0
    getEmailData().forEach(a => { if (normalizeGroup(a.group) === old) { a.group = ''; moved++ } })
    groupNames = groupNames.filter(g => g !== old)
    persistAccounts(getEmailData())
    if (state.groupFilter === old) state.groupFilter = 'all'
    managingGroup = null
    closeModal('group-manage-modal')
    render()
    showToast(moved ? `已删除分组「${old}」，${moved} 个账号移到未分组` : `已删除分组「${old}」`)
  }

  let editingIndex = null
  const openAccountEdit = (index) => {
    const item = getEmailData()[index]
    if (!item) return
    editingIndex = index
    $('#account-edit-email').textContent = item.email
    $('#account-edit-note').value = item.note || ''
    $('#account-edit-group').innerHTML = groupOptionsHtml(normalizeGroup(item.group), true)
    $('#account-edit-new-wrap').hidden = true
    $('#account-edit-new-group').value = ''
    openModal('account-edit-modal')
    setTimeout(() => $('#account-edit-note').focus(), 50)
  }
  const saveAccountEdit = () => {
    if (editingIndex === null) return
    const item = getEmailData()[editingIndex]
    if (!item) return
    let group = $('#account-edit-group').value
    if (group === NEW_GROUP_VALUE) {
      group = normalizeGroup($('#account-edit-new-group').value)
      if (!group) { showToast('请输入新分组名称'); return }
      if (group === '未分组' || group === '全部') { showToast('该名称不可用'); return }
    }
    if (group) ensureGroup(group)
    item.group = group
    item.note = $('#account-edit-note').value.trim().slice(0, 120)
    persistAccounts(getEmailData())
    editingIndex = null
    closeModal('account-edit-modal')
    render()
    showToast('已保存')
  }


  const renderAdSlot = () => {
    const host = document.getElementById('ad-slot')
    if (!host) return
    const cfg = window.INFINIINBOX_ADS || { mode: 'none' }
    const mode = cfg.mode || 'none'
    if (mode === 'adsterra') {
      // Adsterra banner markup is static in index.html; don't clear or hide it.
      host.hidden = false
      host.className = 'ad-slot ad-slot-adsterra'
      return
    }
    host.innerHTML = ''
    host.hidden = true
    host.className = 'ad-slot'
    if (mode === 'sponsor') {
      const s = cfg.sponsor || {}
      if (!s.title && !s.description) return
      host.hidden = false
      host.classList.add('ad-slot-sponsor')
      const href = s.href || '#'
      const cta = s.ctaText || '了解更多'
      host.innerHTML = '<div class="sponsor-bar"><span class="sponsor-badge">赞助</span><div class="sponsor-copy"><strong></strong><span></span></div><a class="btn btn-sm sponsor-cta" rel="noopener noreferrer sponsored"></a></div>'
      host.querySelector('strong').textContent = s.title || ''
      host.querySelector('.sponsor-copy span').textContent = s.description || ''
      const a = host.querySelector('.sponsor-cta')
      a.textContent = cta
      a.href = href
      if (/^https?:/i.test(href)) a.target = '_blank'
      return
    }
    if (mode === 'adsense') {
      const ad = cfg.adsense || {}
      const client = String(ad.client || '').trim()
      const slot = String(ad.slot || '').trim()
      if (!/^ca-pub-[0-9]+$/.test(client) || !slot) return
      host.hidden = false
      host.classList.add('ad-slot-adsense')
      if (!document.querySelector('script[data-infini-adsense]')) {
        const sc = document.createElement('script')
        sc.async = true
        sc.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(client)
        sc.crossOrigin = 'anonymous'
        sc.setAttribute('data-infini-adsense', '1')
        document.head.appendChild(sc)
      }
      const ins = document.createElement('ins')
      ins.className = 'adsbygoogle'
      ins.style.display = 'block'
      ins.setAttribute('data-ad-client', client)
      ins.setAttribute('data-ad-slot', slot)
      ins.setAttribute('data-ad-format', 'horizontal')
      ins.setAttribute('data-full-width-responsive', 'true')
      host.appendChild(ins)
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}) } catch (e) {}
    }
  }

  /* ---------- 初始化 ---------- */
  const init = () => {
    clearLegacyStorage()
    const loaded = hasCookieConsent() ? loadAccountsFromCookies() : { accounts: [], groups: [] }
    emailStore = loaded.accounts
    groupNames = loaded.groups
    state.emailData = emailStore
    applyTheme(getTheme())
    setImportTab('paste')
    render()
    initUpload()
    bindEvents()
    initCookieConsent()
    renderAdSlot()

    window.mailApp = {
      closeModal: closeAllModals
    }
  }

  document.addEventListener('DOMContentLoaded', init)
})()
