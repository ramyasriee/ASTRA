import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub

// MapLibre requires WebGL canvas APIs unavailable in jsdom; stub MapLibre GL while
// still mounting/unmounting Marker elements into the map container DOM for test assertions.
vi.mock('maplibre-gl', () => {
  class MockMap {
    container: HTMLElement
    private handlers: Record<string, Array<() => void>> = {}
    constructor(opts: { container: HTMLElement }) {
      this.container = opts.container
    }
    addControl() {}
    on(event: string, cb: () => void) {
      this.handlers[event] = this.handlers[event] || []
      this.handlers[event].push(cb)
      if (event === 'load') cb()
    }
    addSource() {}
    addLayer() {}
    getSource() {
      return { setData: () => {} }
    }
    flyTo(opts: unknown) {
      const g = globalThis as unknown as { __mapFlyToCalls?: unknown[] }
      g.__mapFlyToCalls = g.__mapFlyToCalls || []
      g.__mapFlyToCalls.push(opts)
    }
    setStyle() {}
    remove() {}
    resize() {
      const g = globalThis as unknown as { __mapResizeCalls?: number }
      g.__mapResizeCalls = (g.__mapResizeCalls ?? 0) + 1
    }
  }

  class MockMarker {
    private el: HTMLElement
    constructor(opts: { element: HTMLElement }) {
      this.el = opts.element
    }
    setLngLat() {
      return this
    }
    addTo(map: MockMap) {
      map.container.appendChild(this.el)
      return this
    }
    remove() {
      this.el.remove()
    }
    getElement() {
      return this.el
    }
  }

  return {
    default: {
      Map: MockMap,
      Marker: MockMarker,
      NavigationControl: class {},
    },
  }
})
