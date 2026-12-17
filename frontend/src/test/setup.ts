import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
})

// MapLibre requires WebGL canvas APIs unavailable in jsdom; stub only MapLibre GL.
vi.mock('maplibre-gl', () => {
  class MockMarker {
    private el: HTMLElement
    constructor(opts: { element: HTMLElement }) {
      this.el = opts.element
    }
    setLngLat() {
      return this
    }
    addTo() {
      return this
    }
    remove() {}
    getElement() {
      return this.el
    }
  }

  class MockMap {
    private handlers: Record<string, Array<() => void>> = {}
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
    setStyle() {}
    remove() {}
  }

  return {
    default: {
      Map: MockMap,
      Marker: MockMarker,
      NavigationControl: class {},
    },
  }
})
