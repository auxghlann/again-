import { Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { dismissToast, toastState } from '../state';

export function Toast() {
  return (
    <Portal>
      <div
        id="toast"
        role="status"
        aria-live="polite"
        class={[
          'fixed left-1/2 -translate-x-1/2 bottom-5 z-50 flex items-center gap-3.5 px-3.5 py-2.5 rounded-xl bg-[#0e1a2c] text-white text-xs shadow-2xl transition-all duration-200 max-w-[92vw] border border-[#25314a]',
          {
            'opacity-100 translate-y-0 pointer-events-auto': Boolean(toastState()),
            'opacity-0 translate-y-4 pointer-events-none': !toastState(),
          },
        ]}
      >
        <Show when={toastState()}>
          {(payload) => (
            <>
              <span>{payload().message}</span>
              <Show when={payload().actionLabel && payload().onAction}>
                <button
                  type="button"
                  class="ml-2 bg-white text-[#0e1a2c] border-0 rounded-md font-semibold text-xs px-2.5 py-1 hover:bg-white/90 transition-colors"
                  onClick={() => {
                    const cb = payload().onAction;
                    dismissToast();
                    cb?.();
                  }}
                >
                  {payload().actionLabel}
                </button>
              </Show>
            </>
          )}
        </Show>
      </div>
    </Portal>
  );
}
