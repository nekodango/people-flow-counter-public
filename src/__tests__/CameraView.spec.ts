import { flushPromises, mount } from '@vue/test-utils'
import { markRaw, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import CameraView from '@/components/CameraView.vue'
import type { SupportedLocale } from '@/i18n'
import type { VideoSource } from '@/types/videoSource'
import { createTestI18nGlobal } from './testI18n'

function cameraSource(stream: MediaStream | null): VideoSource {
  return { kind: 'camera', stream }
}

function demoSource(src = '/demo/test.mp4'): VideoSource {
  return { kind: 'demo', src }
}

function mountCameraView(
  props: { source: VideoSource; mirrored: boolean },
  locale: SupportedLocale = 'ja',
) {
  return mount(CameraView, { global: createTestI18nGlobal(locale), props })
}

describe('CameraView', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sets and clears the Camera video srcObject', async () => {
    const stream = markRaw({} as MediaStream)
    const wrapper = mountCameraView({ source: cameraSource(stream), mirrored: false })
    await nextTick()
    const video = wrapper.get('video').element as HTMLVideoElement

    expect(video.srcObject).toBe(stream)
    expect(video.hasAttribute('src')).toBe(false)

    await wrapper.setProps({ source: cameraSource(null) })
    await flushPromises()

    expect(video.srcObject).toBeNull()
  })

  it('mirrors only a Front Camera source', async () => {
    const wrapper = mountCameraView({
      source: cameraSource({} as MediaStream),
      mirrored: true,
    })

    expect(wrapper.get('video').classes()).toContain('camera-video--mirrored')

    await wrapper.setProps({ source: demoSource(), mirrored: true })
    expect(wrapper.get('video').classes()).not.toContain('camera-video--mirrored')
  })

  it('keeps Camera autoplay and configures every source for inline playback without audio', async () => {
    const wrapper = mountCameraView({ source: cameraSource(null), mirrored: false })
    const video = wrapper.get('video')

    expect(video.attributes()).toHaveProperty('autoplay')
    expect(video.attributes()).toHaveProperty('playsinline')
    expect((video.element as HTMLVideoElement).muted).toBe(true)
    expect(video.attributes()).not.toHaveProperty('controls')

    await wrapper.setProps({ source: demoSource() })
    expect(video.attributes()).not.toHaveProperty('autoplay')
    expect(video.attributes()).not.toHaveProperty('controls')
  })

  it('uses video metadata for a portrait stage aspect ratio and updates after resize', async () => {
    const wrapper = mountCameraView({
      source: cameraSource({} as MediaStream),
      mirrored: false,
    })
    const video = wrapper.get('video').element as HTMLVideoElement

    Object.defineProperties(video, {
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
      videoWidth: { configurable: true, value: 1080 },
      videoHeight: { configurable: true, value: 1920 },
    })
    await wrapper.get('video').trigger('loadedmetadata')

    expect(wrapper.get('.camera-stage').attributes('style')).toContain('aspect-ratio: 1080 / 1920')

    Object.defineProperties(video, {
      videoWidth: { configurable: true, value: 1920 },
      videoHeight: { configurable: true, value: 1080 },
    })
    await wrapper.get('video').trigger('resize')

    expect(wrapper.get('.camera-stage').attributes('style')).toContain('aspect-ratio: 1920 / 1080')
  })

  it('binds an isolated Demo source to the same non-mirrored video without native controls', async () => {
    const wrapper = mountCameraView({ source: demoSource(), mirrored: true })
    await flushPromises()
    const videoWrapper = wrapper.get('video')
    const video = videoWrapper.element as HTMLVideoElement

    expect(video.srcObject).toBeNull()
    expect(video.getAttribute('src')).toBe('/demo/test.mp4')
    expect(videoWrapper.classes()).not.toContain('camera-video--mirrored')
    expect(videoWrapper.attributes()).not.toHaveProperty('autoplay')
    expect(videoWrapper.attributes()).not.toHaveProperty('controls')
    expect(video.muted).toBe(true)
    expect(videoWrapper.attributes()).toHaveProperty('playsinline')
  })

  it('reuses one video and cleans up Camera and Demo bindings without stopping tracks', async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    const stopFirst = vi.fn<() => void>()
    const stopSecond = vi.fn<() => void>()
    const firstStream = markRaw({
      getTracks: () => [{ stop: stopFirst }],
    } as unknown as MediaStream)
    const secondStream = markRaw({
      getTracks: () => [{ stop: stopSecond }],
    } as unknown as MediaStream)
    const wrapper = mountCameraView({ source: cameraSource(firstStream), mirrored: false })
    await flushPromises()
    const video = wrapper.get('video').element as HTMLVideoElement

    await wrapper.setProps({ source: demoSource() })
    await flushPromises()
    expect(wrapper.get('video').element).toBe(video)
    expect(video.srcObject).toBeNull()
    expect(video.getAttribute('src')).toBe('/demo/test.mp4')

    await wrapper.get('video').trigger('ended')
    await wrapper.get('video').trigger('error')
    expect(wrapper.emitted('demo-ended')).toHaveLength(1)
    expect(wrapper.emitted('demo-error')).toHaveLength(1)

    await wrapper.setProps({ source: cameraSource(secondStream) })
    await flushPromises()
    expect(wrapper.get('video').element).toBe(video)
    expect(video.srcObject).toBe(secondStream)
    expect(video.hasAttribute('src')).toBe(false)
    expect(pause).toHaveBeenCalled()
    expect(load).toHaveBeenCalled()
    expect(stopFirst).not.toHaveBeenCalled()
    expect(stopSecond).not.toHaveBeenCalled()

    await wrapper.get('video').trigger('ended')
    await wrapper.get('video').trigger('error')
    expect(wrapper.emitted('demo-ended')).toHaveLength(1)
    expect(wrapper.emitted('demo-error')).toHaveLength(1)
  })

  it('does not rebind an equivalent Camera source object', async () => {
    const stream = markRaw({} as MediaStream)
    const wrapper = mountCameraView({ source: cameraSource(stream), mirrored: false })
    await flushPromises()
    const video = wrapper.get('video').element as HTMLVideoElement
    const changesBefore = wrapper.emitted('video-change')?.length ?? 0

    await wrapper.setProps({ source: cameraSource(stream) })
    await flushPromises()

    expect(wrapper.get('video').element).toBe(video)
    expect(video.srcObject).toBe(stream)
    expect(wrapper.emitted('video-change')).toHaveLength(changesBefore)
  })

  it('localizes its default empty fallback without changing the video element', () => {
    const wrapper = mountCameraView({ source: cameraSource(null), mirrored: false }, 'en')

    expect(wrapper.get('.camera-placeholder').text()).toBe('Camera is not initialized yet')
    expect(wrapper.find('video').exists()).toBe(true)
  })
})
