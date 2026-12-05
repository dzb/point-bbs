import { test, expect, type Page, type Route } from '@playwright/test'

// Serve the real bundled SPA, with controllable API replies to reproduce timing and retry cases.
const list = (items: unknown[], total = items.length, page = 1) => ({ items, total, page, pageSize: 30 })
const ok = (route: Route, data: unknown) => route.fulfill({ json: { code: 0, message: 'success', data } })
const fail = (route: Route) => route.fulfill({ status: 503, json: { message: 'unavailable' } })
const topic = (id: number, title: string) => ({ id, title, commentCount: 0, createTime: 1 })
const batch = () => Array.from({ length: 30 }, (_, i) => topic(i + 1, 'Topic ' + (i + 1)))
const more = (page: Page) => page.getByRole('button', { name: '显示更多' })
const retry = (page: Page) => page.getByRole('button', { name: '重试加载' })
const next = (page: Page, path: string) =>
  page.evaluate((path) => {
    location.hash = path
  }, path)
const message = (id: number, extraData: object | null, content = 'Dee 回复了你的评论') => ({
  id,
  fromId: 12,
  userId: 9,
  type: 0,
  status: 0,
  title: '新回复',
  content,
  createTime: 1,
  extraData: extraData && JSON.stringify(extraData),
})
const messages = async (page: Page, rows: ReturnType<typeof message>[]) => {
  await page.route('**/api/users/9/messages?*', (r) => ok(r, list(rows)))
  await page.goto('/#/messages')
  await expect(page.locator('.msg-card')).toHaveCount(rows.length)
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', async (r) => {
    const path = new URL(r.request().url()).pathname
    if (path === '/api/users/current') return ok(r, { id: 9, nickname: 'Tester' })
    if (path === '/api/users/current/permissions') return ok(r, [])
    if (path.endsWith('/unread')) return ok(r, { count: 0 })
    return ok(r, [])
  })
})

test('the last partial search page removes the load-more button', async ({ page }) => {
  await page.route('**/api/topics/search?*', (r) =>
    new URL(r.request().url()).searchParams.get('page') === '1'
      ? ok(r, list(batch(), 31))
      : ok(r, list([topic(31, 'Last result')], 31, 2)),
  )
  await page.goto('/#/search?q=topic')
  await more(page).click()
  await expect(page.getByText('Last result', { exact: true })).toBeVisible()
  await expect(more(page)).toHaveCount(0)
})

test('retry after a failed next page fetches the missing page', async ({ page }) => {
  const pages: number[] = []
  await page.route('**/api/topics/search?*', (r) => {
    const n = Number(new URL(r.request().url()).searchParams.get('page'))
    pages.push(n)
    if (pages.length === 2) return fail(r)
    return ok(r, list(n === 1 ? batch() : [topic(31, 'Recovered result')], 31, n))
  })
  await page.goto('/#/search?q=topic')
  await more(page).click()
  await expect.poll(() => pages.length).toBe(2)
  await more(page).or(retry(page)).click()
  await expect(page.getByText('Recovered result')).toBeVisible()
  expect(pages).toEqual([1, 2, 2])
})

test('an initial service failure offers a retry instead of showing no matches', async ({ page }) => {
  let count = 0
  await page.route('**/api/topics/search?*', (r) =>
    ++count === 1 ? fail(r) : ok(r, list([topic(1, 'Recovered result')])),
  )
  await page.goto('/#/search?q=topic')
  await retry(page).click()
  await expect(page.getByText('Recovered result')).toBeVisible()
})

test('older results cannot replace a newer search', async ({ page }) => {
  let old!: Route
  await page.route('**/api/topics/search?*', (r) => {
    if (new URL(r.request().url()).searchParams.get('q') === 'old') {
      old = r
      return
    }
    return ok(r, list([topic(2, 'New result')]))
  })
  await page.goto('/#/search?q=old')
  await expect.poll(() => Boolean(old)).toBe(true)
  await next(page, '/search?q=new')
  await expect(page.getByText('New result')).toBeVisible()
  const received = page.waitForResponse((r) => r.url() === old.request().url())
  await ok(old, list([topic(1, 'Obsolete result')]))
  await received
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(page.getByText('New result')).toBeVisible()
  await expect(page.getByText('Obsolete result')).toHaveCount(0)
})

test('clearing the query clears the old pagination control', async ({ page }) => {
  await page.route('**/api/topics/search?*', (r) => ok(r, list(batch(), 40)))
  await page.goto('/#/search?q=topic')
  await expect(more(page)).toBeVisible()
  await next(page, '/search')
  await expect(page.getByText('没有找到相关帖子')).toBeVisible()
  await expect(more(page)).toHaveCount(0)
})

test('changing the profile in a followers route loads that profile', async ({ page }) => {
  await page.route('**/api/users/*/followers?*', (r) => {
    const id = new URL(r.request().url()).pathname.split('/')[3]
    return ok(r, list([{ id: 50, nickname: 'Follower of ' + id }]))
  })
  await page.goto('/#/users/12/followers')
  await expect(page.getByText('Follower of 12')).toBeVisible()
  await next(page, '/users/15/followers')
  await expect(page.getByText('Follower of 15')).toBeVisible()
  await expect(page.getByText('Follower of 12')).toHaveCount(0)
})

test('a pending follower page has only one in-flight request', async ({ page }) => {
  const pending: Route[] = []
  await page.route('**/api/users/12/followers?*', (r) => {
    const n = Number(new URL(r.request().url()).searchParams.get('page'))
    if (n > 1) {
      pending.push(r)
      return
    }
    return ok(
      r,
      list(
        Array.from({ length: 30 }, (_, i) => ({ id: i + 1, nickname: 'U' + i })),
        75,
      ),
    )
  })
  await page.goto('/#/users/12/followers')
  await more(page).click()
  await expect.poll(() => pending.length).toBe(1)
  await more(page).dispatchEvent('click')
  await ok(pending[0], list([{ id: 31, nickname: 'Next follower' }], 75, 2))
  await expect(page.getByText('Next follower')).toBeVisible()
  expect(pending).toHaveLength(1)
})

test('system notices without navigation can be marked read', async ({ page }) => {
  let ids: number[] | null = null
  await page.route('**/api/users/9/messages/read', (r) => {
    ids = r.request().postDataJSON().ids
    return ok(r, null)
  })
  await messages(page, [message(1, null)])
  await page.locator('.msg-card').click()
  await expect(page.locator('.msg-card.unread')).toHaveCount(0)
  expect(ids).toEqual([1])
})

test('a failed mark-read keeps the message unread', async ({ page }) => {
  await page.route('**/api/users/9/messages/read', fail)
  await messages(page, [message(1, { type: 'comment', id: 7 })])
  const received = page.waitForResponse((r) => r.url().endsWith('/messages/read'))
  await page.locator('.msg-card').click()
  await received
  await expect(page.locator('.msg-card.unread')).toHaveCount(1)
})

test('the inbox displays the full system notice and full sender name', async ({ page }) => {
  const content = '你的账号已被禁言至 2026-12-06 09:00'
  await messages(page, [message(1, null, content), message(2, { type: 'user', id: 12 }, 'Mary Ann 关注了你')])
  await expect(page.locator('.msg-card').first()).toContainText(content)
  await expect(page.locator('.msg-card').last()).toContainText('Mary Ann 关注了你')
})

test('an inline reply quotes the comment that triggered the notification', async ({ page }) => {
  let payload: { quoteId?: number } = {}
  await page.route('**/api/topics/21/comments', (r) => {
    payload = r.request().postDataJSON()
    return ok(r, {})
  })
  await messages(page, [message(1, { type: 'topic', id: 21, commentId: 55 })])
  const card = page.locator('.msg-card')
  await card.getByRole('button', { name: '回复', exact: true }).click()
  await card.getByRole('textbox').fill('Reply here')
  const received = page.waitForResponse((r) => r.url().endsWith('/topics/21/comments'))
  await card.getByRole('button', { name: '回复', exact: true }).last().click()
  await received
  expect(payload.quoteId).toBe(55)
})

test('a previous reply finishing preserves the currently edited draft', async ({ page }) => {
  let pending!: Route
  await page.route('**/api/topics/11/comments', (r) => {
    pending = r
  })
  await messages(page, [message(1, { type: 'topic', id: 11 }), message(2, { type: 'topic', id: 12 })])
  const first = page.locator('.msg-card').first()
  const second = page.locator('.msg-card').last()
  await first.getByRole('button', { name: '回复', exact: true }).click()
  await first.getByRole('textbox').fill('First')
  await first.getByRole('button', { name: '回复', exact: true }).last().click()
  await expect.poll(() => Boolean(pending)).toBe(true)
  await second.getByRole('button', { name: '回复', exact: true }).click()
  await second.getByRole('textbox').fill('Second draft')
  const received = page.waitForResponse((r) => r.url().endsWith('/topics/11/comments'))
  await ok(pending, {})
  await received
  await expect(second.getByRole('textbox')).toHaveValue('Second draft')
})
