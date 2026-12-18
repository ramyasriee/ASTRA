import landingHtml from '../../public/landing/index.html?raw'
import { describe, expect, it } from 'vitest'

describe('ASTRA landing page assets', () => {
  it('loads styles, scripts and brand images from the correct paths on both landing routes', () => {
    const document = new DOMParser().parseFromString(landingHtml, 'text/html')

    expect(document.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe('/landing/styles.css')
    expect(document.querySelector('script[src]')?.getAttribute('src')).toBe('/landing/script.js')
    expect(document.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe('/papertrail-mark.svg')
    for (const image of document.querySelectorAll('.wordmark-mark')) {
      expect(image.getAttribute('src')).toBe('/papertrail-mark.svg')
    }
  })
})
