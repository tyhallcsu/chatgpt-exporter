// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest'
import { FLOATING_HOST_ID, MOUNT_ATTRIBUTE, SIDEBAR_FOOTER_VAR, getNavMenuMounts, syncSidebarFooterSpace } from '../src/utils/navMount'
import type { NavMenuMount } from '../src/utils/navMount'

/**
 * Structural fixtures. Only the attributes mount discovery relies on are kept —
 * no styling classes and no conversation content — so these describe the
 * navigation contract rather than a snapshot of ChatGPT's markup.
 *
 * happy-dom has no layout engine, so `getClientRects()` is stubbed to model
 * which elements are actually rendered. That is the point of several of these
 * cases: ChatGPT ships more than one shell and hides the inactive one.
 */

/** Marks a subtree as not rendered, the way `display: none` would. */
function hide(root: Element) {
    for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
        ;(element as any).getClientRects = () => []
    }
}

/** Marks a subtree as rendered. */
function show(root: Element, height = 20) {
    for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
        ;(element as any).getClientRects = () => [{ width: 100, height }]
    }
}

/** Gives an element a measurable box, which the footer strategy needs. */
function sized(element: Element, height: number) {
    ;(element as any).getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        width: 100,
        height,
        top: 0,
        left: 0,
        right: 100,
        bottom: height,
    })
}

/**
 * Gives the document itself a size, so `documentHasLayout()` is true. Without
 * this a fixture models a document with no layout engine, where every candidate
 * is deliberately kept.
 */
function withLayout() {
    ;(document.body as any).getClientRects = () => [{ width: 1440, height: 900 }]
}

/**
 * The live layout that exposed the bug: the rail markup is still in the DOM but
 * hidden, while the visible sidebar is a panel whose scroll viewport has no
 * footer sibling — ChatGPT's account row is an absolutely positioned group
 * outside the navigation element, and the scroll area reserves its band with
 * `--sidebar-footer-height`.
 */
const HIDDEN_RAIL_WITH_VISIBLE_FOOTER = `
<div id="root">
  <nav data-app-navigation-rail="true" class="hidden-rail">
    <div class="rail-row"><div><button aria-haspopup="menu" aria-label="Open profile menu"></button></div></div>
  </nav>
  <div class="owner" style="--sidebar-footer-height: 64px">
    <nav class="visible-panel">
      <div data-app-action-sidebar-scroll></div>
    </nav>
    <div class="account-footer" style="position: absolute; bottom: 0px">
      <button aria-haspopup="menu" aria-label="Open profile menu"></button>
    </div>
  </div>
</div>`

/** The same shell with no identifiable footer group to sit in. */
const VISIBLE_PANEL_WITHOUT_FOOTER = `
<div id="root">
  <nav data-app-navigation-rail="true" class="hidden-rail">
    <div class="rail-row"><div><button aria-haspopup="menu" aria-label="Open profile menu"></button></div></div>
  </nav>
  <nav class="visible-panel">
    <div class="panel-header"></div>
    <div data-app-action-sidebar-scroll></div>
  </nav>
</div>`

/**
 * Collapsed sidebar. The rail's last row holds the account control, and the
 * expanded panel stays in the DOM at zero size.
 */
const VISIBLE_RAIL_WITH_COLLAPSED_PANEL = `
<div id="root">
  <nav data-app-navigation-rail="true" class="visible-rail">
    <div class="rail-nav"><button data-sidebar-destination="builtin:automations"></button></div>
    <div class="profile-row"><div class="row-inner"><button aria-haspopup="menu" aria-label="Open profile menu"></button></div></div>
  </nav>
  <nav class="collapsed-panel">
    <div data-app-action-sidebar-scroll></div>
  </nav>
</div>`

/** Pre-redesign shell, where the footer really is the scroll area's sibling. */
const LEGACY_FOOTER = `
<div id="root">
  <nav class="legacy">
    <div data-app-action-sidebar-scroll></div>
    <div class="footer"><button aria-haspopup="menu"></button></div>
  </nav>
</div>`

/** A shell with no anchor the exporter recognises. */
const UNKNOWN_SHELL = `<div id="root"><div class="mystery-shell"></div></div>`

function mountAll() {
    const mounts = getNavMenuMounts()
    mounts.forEach(({ insert }: NavMenuMount) => insert(document.createElement('div')))
    return mounts
}

function mounted() {
    return Array.from(document.querySelectorAll(`[${MOUNT_ATTRIBUTE}]`))
}

function strategy() {
    return mounted()[0]?.getAttribute(MOUNT_ATTRIBUTE)
}

/** Sets up the current expanded shell with measurable boxes. */
function expandedShell() {
    document.body.innerHTML = HIDDEN_RAIL_WITH_VISIBLE_FOOTER
    withLayout()
    hide(document.querySelector('.hidden-rail')!)
    show(document.querySelector('.owner')!)
    const owner = document.querySelector<HTMLElement>('.owner')!
    const footer = document.querySelector<HTMLElement>('.account-footer')!
    sized(owner, 800)
    sized(footer, 64)
    return { owner, footer }
}

beforeEach(() => {
    document.body.innerHTML = ''
    document.getElementById(FLOATING_HOST_ID)?.remove()
})

describe('getNavMenuMounts', () => {
    it('skips a hidden rail and mounts into the rendered sidebar footer', () => {
        // Regression: 2.36.1 found the rail's profile button with
        // `document.querySelector` regardless of whether the rail was rendered,
        // so on the expanded sidebar the launcher was mounted into a
        // `display: none` subtree and was invisible. (#397, #398)
        const { footer } = expandedShell()

        mountAll()

        expect(mounted()).toHaveLength(1)
        expect(strategy()).toBe('sidebar-footer')
        expect(document.querySelector('.hidden-rail')!.contains(mounted()[0])).toBe(false)
        // Above the account row, not on top of it.
        expect(footer.firstElementChild).toBe(mounted()[0])
    })

    it('grows the footer reservation so the conversation list stays reachable', () => {
        // The footer is absolutely positioned against the sidebar's bottom edge
        // and the scroll area reserves its band with `--sidebar-footer-height`.
        // An extra row makes the footer taller, so the reservation has to follow
        // or the last conversation ends up underneath it.
        const { owner, footer } = expandedShell()
        sized(footer, 104)

        mountAll()

        expect(owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)).toBe('104px')
    })

    it('gives the collapsed rail a row of its own', () => {
        // Regression: the insertion target was the profile button's single-child
        // wrapper, so the launcher became a second flex item *inside* the account
        // row and overlapped the profile control.
        document.body.innerHTML = VISIBLE_RAIL_WITH_COLLAPSED_PANEL
        withLayout()
        show(document.querySelector('.visible-rail')!)
        hide(document.querySelector('.collapsed-panel')!)

        mountAll()

        expect(mounted()).toHaveLength(1)
        expect(strategy()).toBe('nav-rail')
        const profileRow = document.querySelector('.profile-row')!
        expect(profileRow.contains(mounted()[0])).toBe(false)
        // A sibling row of the rail, immediately before the account row.
        expect(mounted()[0].parentElement).toBe(document.querySelector('.visible-rail'))
        expect(mounted()[0].nextElementSibling).toBe(profileRow)
    })

    it('falls back to the panel row when no footer group is identifiable', () => {
        document.body.innerHTML = VISIBLE_PANEL_WITHOUT_FOOTER
        withLayout()
        hide(document.querySelector('.hidden-rail')!)
        show(document.querySelector('.visible-panel')!)

        mountAll()

        expect(strategy()).toBe('sidebar-panel')
        expect(document.querySelector('.visible-panel')!.lastElementChild).toBe(mounted()[0])
    })

    it('still prefers the legacy footer when that shell is served', () => {
        document.body.innerHTML = LEGACY_FOOTER
        withLayout()
        show(document.querySelector('.legacy')!)

        mountAll()

        expect(strategy()).toBe('sidebar-footer-sibling')
    })

    it('uses its own launcher when the page is laid out but every anchor is hidden', () => {
        // The narrow shell with the drawer closed: the rail is in the DOM at zero
        // size, so mounting into it produced a 0x0 launcher.
        document.body.innerHTML = VISIBLE_RAIL_WITH_COLLAPSED_PANEL
        withLayout()
        hide(document.querySelector('.visible-rail')!)
        hide(document.querySelector('.collapsed-panel')!)

        mountAll()

        expect(mounted()).toHaveLength(1)
        expect(strategy()).toBe('floating')
        expect(document.getElementById(FLOATING_HOST_ID)).not.toBeNull()
    })

    it('keeps every candidate when nothing reports a size', () => {
        // No layout information at all — first paint, or a detached document.
        // Dropping everything here would mean never mounting.
        document.body.innerHTML = VISIBLE_RAIL_WITH_COLLAPSED_PANEL

        expect(getNavMenuMounts().length).toBeGreaterThan(0)
    })
})

describe('mount lifecycle', () => {
    /** Mirrors the inject/cleanup loop in `main.tsx`. */
    function createSync() {
        const injectionMap = new Map<Element, Element>()
        return () => {
            const mounts = getNavMenuMounts()
            const active = new Set(mounts.map(({ target }) => target))
            injectionMap.forEach((container, target) => {
                if (!target.isConnected || !container.isConnected || !active.has(target)) {
                    container.remove()
                    injectionMap.delete(target)
                }
            })
            mounts.forEach(({ target, insert }) => {
                if (injectionMap.has(target)) return
                const container = document.createElement('div')
                injectionMap.set(target, container)
                insert(container)
            })
            const host = document.getElementById(FLOATING_HOST_ID)
            if (host && host.children.length === 0) host.remove()
            syncSidebarFooterSpace()
        }
    }

    it('does not duplicate the menu across repeated syncs', () => {
        expandedShell()
        const sync = createSync()

        sync()
        sync()
        sync()

        expect(mounted()).toHaveLength(1)
    })

    it('moves to the rail when the sidebar collapses, leaving one menu', () => {
        expandedShell()
        const sync = createSync()
        sync()
        expect(strategy()).toBe('sidebar-footer')

        // Collapsing hides the panel and renders the rail instead.
        hide(document.querySelector('.owner')!)
        show(document.querySelector('.hidden-rail')!)
        sync()

        expect(mounted()).toHaveLength(1)
        expect(strategy()).toBe('nav-rail')
    })

    it('restores the footer reservation it grew once the footer goes away', () => {
        const { owner, footer } = expandedShell()
        sized(footer, 104)
        const sync = createSync()
        sync()
        expect(owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)).toBe('104px')

        footer.remove()
        sync()

        // ChatGPT's own value, verbatim.
        expect(owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)).toBe('64px')
    })

    it('leaves a newer value ChatGPT applied alone', () => {
        // Cleanup must only undo the exporter's own write. Clobbering a value
        // ChatGPT set after ours would break its layout instead of restoring it.
        const { owner, footer } = expandedShell()
        sized(footer, 104)
        const sync = createSync()
        sync()
        expect(owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)).toBe('104px')

        owner.style.setProperty(SIDEBAR_FOOTER_VAR, '72px')
        footer.remove()
        sync()

        expect(owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)).toBe('72px')
    })

    it('drops the floating launcher once a real sidebar appears', () => {
        document.body.innerHTML = UNKNOWN_SHELL
        withLayout()
        const sync = createSync()
        sync()
        expect(document.getElementById(FLOATING_HOST_ID)).not.toBeNull()

        document.body.innerHTML = VISIBLE_RAIL_WITH_COLLAPSED_PANEL
        withLayout()
        show(document.querySelector('.visible-rail')!)
        hide(document.querySelector('.collapsed-panel')!)
        sync()

        expect(document.getElementById(FLOATING_HOST_ID)).toBeNull()
        expect(mounted()).toHaveLength(1)
        expect(strategy()).toBe('nav-rail')
    })
})
