/** Purpose: Verify camera cleanup while a previous initial stream request is outstanding.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CameraCapture } from './CameraCapture';

it(
  'stops a stream which resolves after its initial camera request was replaced',
  /** Covers a stale initial stream after the overlay restarts. @returns Promise settling after assertions. */ async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let resolveFirst!: (stream: MediaStream) => void;
    const first = new Promise<MediaStream>(
      /** Defers the original camera stream. @param resolve Delivers the stream. @returns No value. */
      (resolve) => {
        resolveFirst = resolve;
      },
    );
    const replacement = new Promise<MediaStream>(
      /** Leaves the replacement stream pending during cleanup assertions. @returns No value. */
      () => undefined,
    );
    const stop = vi.fn();
    const stream = {
      getTracks:
        /** Returns the fake camera track. @returns Fake track. */ () => [
          { stop },
        ],
    } as unknown as MediaStream;
    const previousMediaDevices = Object.getOwnPropertyDescriptor(
      navigator,
      'mediaDevices',
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockReturnValue(replacement) },
    });
    const reactGlobal = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const callbacks = {
      onCapture: vi.fn(),
      onUpload: vi.fn(),
      onClose: vi.fn(),
    };

    try {
      await act(
        /** Opens the overlay with a delayed media request. @returns Promise settling after mount. */ async () =>
          root.render(
            <CameraCapture {...callbacks} initialStreamPromise={first} />,
          ),
      );
      await act(
        /** Replaces the outstanding initial media request. @returns Promise settling after render. */ async () =>
          root.render(
            <CameraCapture {...callbacks} initialStreamPromise={replacement} />,
          ),
      );
      await act(
        /** Resolves the abandoned request. @returns Promise settling after cleanup. */ async () =>
          resolveFirst(stream),
      );
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      act(/** Unmounts the overlay. @returns No value. */ () => root.unmount());
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
      if (previousMediaDevices)
        Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      container.remove();
    }
  },
);
