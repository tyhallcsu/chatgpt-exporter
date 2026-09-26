/**
 * Mount discovery for the exporter's navigation menu.
 *
 * Kept apart from `main.tsx` so placement can be regression-tested against
 * structural fixtures. Strategies are tried in order and the first that yields a
 * target the user can actually see wins, so exactly one menu is mounted even
 * when several anchors are present in the DOM at once.
 */

export const PROFILE_BUTTON_SELECTOR = '[data-testid="accounts-profile-button"]'
export const SIDEBAR_SCROLL_SELECTOR = '[data-app-action-sidebar-scroll]'
export const AUTOMATIONS_SELECTOR = '[data-sidebar-destination="builtin:automations"]'
export const RAIL_SELECTOR = '[data-app-navigation-rail]'
// The redesigned navigation rail keeps the help and profile menus in its footer.
export const RAIL_MENU_BUTTON_SELECTOR = `${RAIL_SELECTOR} button[aria-haspopup="menu"]`
/** Host of the exporter's own launcher when no navigation anchor is usable. */
export const FLOATING_HOST_ID = 'chatgpt-exporter-floating-root'
/** Records which strategy placed a menu, so CSS and tests can tell them apart. */
export const MOUNT_ATTRIBUTE = 'data-ce-mount'
/** ChatGPT's inline custom property reserving room for the sidebar footer. */
export const SIDEBAR_FOOTER_VAR = '--sidebar-footer-height'

/**
 * Whether the document reports layout at all.
 *
 * `preferRendered` keeps every candidate when nothing has a size, so the menu
 * still mounts during first layout or in a document with no layout engine. That
 * escape hatch must not apply once the page really is laid out: ChatGPT keeps
 * the inactive navigation shell in the DOM at zero size, and mounting into one
 * produces a 0x0 launcher when a later strategy would have placed a visible menu.
 */
function documentHasLayout() {
    const body = document.body
    return !!body && typeof body.getClientRects === 'function' && body.getClientRects().length > 0
}

/**
 * Drops candidates that are in the DOM but not rendered.
 *
 * ChatGPT ships both the expanded panel and the collapsed rail and hides
 * whichever is inactive, so "the selector matched" is not the same as "the user
 * can see it".
 */
export function preferRendered<T extends Element>(elements: T[]): T[] {
    const rendered = elements.filter(element =>
        typeof element.getClientRects === 'function' && element.getClientRects().length > 0)
    if (rendered.length > 0) return rendered
    return documentHasLayout() ? [] : elements
}

interface SidebarFooter {
    /** The bottom-anchored group ChatGPT overlays on the sidebar (the account row). */
    group: HTMLElement
    /** The element carrying `--sidebar-footer-height`, which the scroll area reserves. */
    owner: HTMLElement
}

function pxOf(value: string) {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : Number.NaN
}

/**
 * Finds the footer ChatGPT overlays on the sidebar, and the element that
 * reserves room for it.
 *
 * The scroll area keeps clear of the footer with `margin-bottom:
 * var(--sidebar-footer-height)`, and the footer itself is absolutely positioned
 * against the sidebar's bottom edge, *outside* the navigation element. Anything
 * appended to the navigation therefore lands in the band the footer already
 * occupies. Identified structurally — the bottom-anchored box holding a control
 * of its own — so no localised label or generated class name is relied on.
 */
function getSidebarFooter(scrollRoot: Element): SidebarFooter | null {
    let owner = scrollRoot.parentElement as HTMLElement | null
    while (owner && !owner.style?.getPropertyValue(SIDEBAR_FOOTER_VAR)) {
        owner = owner.parentElement as HTMLElement | null
    }
    if (!owner) return null

    // Matching the declared height exactly proved brittle — any scaling makes
    // the rendered height and the declared value disagree. Take the tallest
    // bottom-anchored group instead: rendered, holding a control of its own, and
    // small enough to be a footer rather than the whole sidebar.
    const ownerHeight = owner.getBoundingClientRect().height
    const group = Array.from(owner.querySelectorAll<HTMLElement>('*')).filter((element) => {
        if (element.contains(scrollRoot) || scrollRoot.contains(element)) return false
        if (element.getClientRects().length === 0) return false
        const style = getComputedStyle(element)
        if (style.position !== 'absolute' || pxOf(style.bottom) !== 0) return false
        if (!element.querySelector('button, [role="button"], a[href]')) return false
        const height = element.getBoundingClientRect().height
        return height > 0 && (ownerHeight <= 0 || height <= ownerHeight * 0.4)
    }).reduce<HTMLElement | null>((best, element) => {
        if (!best) return element
        return element.getBoundingClientRect().height > best.getBoundingClientRect().height ? element : best
    }, null)
    if (!group) return null

    return { group, owner }
}

/** Owners whose reservation the exporter has grown, and the footer it measured. */
const reservations = new Map<HTMLElement, { group: HTMLElement, original: string | null, applied: string }>()

/**
 * Grows the reservation to the footer's current height.
 *
 * Adding a row makes the footer taller; without this the extra height would
 * cover the end of the conversation list instead of pushing it up, and the last
 * item could not be scrolled to. Uses ChatGPT's own reservation property rather
 * than a negative margin or a stacking-order trick.
 */
export function reserveSidebarFooterSpace(owner: HTMLElement, group: HTMLElement) {
    const needed = Math.ceil(group.getBoundingClientRect().height)
    if (!Number.isFinite(needed) || needed <= 0) return

    const applied = `${needed}px`
    const current = owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR)
    const previous = reservations.get(owner)
    if (previous?.applied === applied && current === applied) return

    reservations.set(owner, {
        group,
        // Whatever ChatGPT had before the exporter first grew it.
        original: previous ? previous.original : (current || null),
        applied,
    })
    owner.style.setProperty(SIDEBAR_FOOTER_VAR, applied)
}

/**
 * Puts the reservation back as ChatGPT had it — but only when the value on the
 * element is still the exporter's own, so a newer one ChatGPT has since applied
 * is left alone.
 */
export function releaseSidebarFooterSpace(owner: HTMLElement) {
    const state = reservations.get(owner)
    if (!state) return
    reservations.delete(owner)
    if (owner.style.getPropertyValue(SIDEBAR_FOOTER_VAR) !== state.applied) return
    if (state.original === null) owner.style.removeProperty(SIDEBAR_FOOTER_VAR)
    else owner.style.setProperty(SIDEBAR_FOOTER_VAR, state.original)
}

/** Re-measures every grown reservation. Cheap, and called from the mount sync. */
export function syncSidebarFooterSpace() {
    reservations.forEach(({ group }, owner) => {
        if (!owner.isConnected || !group.isConnected || !group.querySelector(`[${MOUNT_ATTRIBUTE}]`)) {
            releaseSidebarFooterSpace(owner)
            return
        }
        reserveSidebarFooterSpace(owner, group)
    })
}

export interface NavMenuMount {
    target: Element
    insert: (container: Element) => void
}

/** The rail's own direct child that holds `element`, i.e. one whole rail row. */
function railRowOf(element: Element, rail: Element | null) {
    if (!rail) return null
    let row: Element | null = element
    while (row?.parentElement && row.parentElement !== rail) row = row.parentElement
    return row?.parentElement === rail ? row : null
}

function getNavMenuInsertionTarget(target: Element) {
    const wrapper = target.parentElement
    if (!wrapper || wrapper.children.length !== 1) return target

    return wrapper
}

/**
 * Resolves where the menu should live right now. Strategies are tried in order
 * and the first that yields a *rendered* target wins, so exactly one menu is
 * mounted even when several anchors are present in the DOM at once.
 */
export function getNavMenuMounts(): NavMenuMount[] {
    const profileButtons = preferRendered(Array.from(document.querySelectorAll(PROFILE_BUTTON_SELECTOR)))
    if (profileButtons.length > 0) {
        return profileButtons.map(target => ({
            target,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'profile-button')
                getNavMenuInsertionTarget(target).before(container)
            },
        }))
    }

    const scrollRoots = preferRendered(Array.from(document.querySelectorAll(SIDEBAR_SCROLL_SELECTOR)))

    const profileFooters = scrollRoots
        .map(scrollRoot => scrollRoot.nextElementSibling)
        .filter((footer): footer is Element => !!footer?.querySelector('button[aria-haspopup="menu"]'))
    if (profileFooters.length > 0) {
        return profileFooters.map(target => ({
            target,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'sidebar-footer-sibling')
                target.prepend(container)
            },
        }))
    }

    // Expanded sidebar, current shell. The menu becomes a row inside the footer
    // ChatGPT overlays on the sidebar, directly above the account row, and the
    // reservation grows so neither row covers the other or the conversation list.
    const footers = scrollRoots
        .map(scrollRoot => getSidebarFooter(scrollRoot))
        .filter((footer): footer is SidebarFooter => footer !== null)
    if (footers.length > 0) {
        return footers.map(({ group, owner }) => ({
            target: group,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'sidebar-footer')
                group.prepend(container)
                reserveSidebarFooterSpace(owner, group)
            },
        }))
    }

    // Expanded sidebar, no identifiable footer group. There is no sibling to sit
    // above, so the menu becomes the panel's own last row and keeps itself clear
    // of the reserved band with a matching margin.
    const panels = scrollRoots.filter(scrollRoot => !!scrollRoot.parentElement)
    if (panels.length > 0) {
        return panels.map(scrollRoot => ({
            target: scrollRoot,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'sidebar-panel')
                scrollRoot.parentElement!.append(container)
            },
        }))
    }

    // Collapsed sidebar. The rail is a column of rows, and its last one holds the
    // account control — which is itself the `aria-haspopup="menu"` button this
    // selector finds. Inserting next to that button put the menu *inside* the
    // account row as a second flex item, on top of it. Insert before the whole
    // row instead, so the menu gets a row of the rail to itself.
    const railMenuButtons = preferRendered(Array.from(document.querySelectorAll(RAIL_MENU_BUTTON_SELECTOR)))
    if (railMenuButtons.length > 0) {
        const railMenuButton = railMenuButtons[0]
        const rail = railMenuButton.closest(RAIL_SELECTOR)
        return [{
            target: railMenuButton,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'nav-rail')
                const row = railRowOf(railMenuButton, rail)
                if (row) row.before(container)
                else getNavMenuInsertionTarget(railMenuButton).before(container)
            },
        }]
    }

    const automations = preferRendered(Array.from(document.querySelectorAll(AUTOMATIONS_SELECTOR)))
    if (automations.length > 0) {
        return automations.map(target => ({
            target,
            insert: (container) => {
                container.setAttribute(MOUNT_ATTRIBUTE, 'automations')
                getNavMenuInsertionTarget(target).before(container)
            },
        }))
    }

    // Nothing recognisable is rendered — the narrow shell with the drawer closed,
    // say. Rather than mount into a hidden shell and disappear, the exporter puts
    // a launcher in a container it owns outright, so no app DOM is touched. It is
    // superseded as soon as a real anchor appears.
    if (!document.body) return []
    return [{
        target: document.body,
        insert: (container) => {
            container.setAttribute(MOUNT_ATTRIBUTE, 'floating')
            const host = document.getElementById(FLOATING_HOST_ID) ?? (() => {
                const element = document.createElement('div')
                element.id = FLOATING_HOST_ID
                document.body.append(element)
                return element
            })()
            host.append(container)
        },
    }]
}
