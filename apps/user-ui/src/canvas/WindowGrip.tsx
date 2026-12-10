// The corner grip that resizes a chat window on the desktop canvas (the mockup's area resize mark).
import type {useWindowResize} from './useWindowResize';

export function WindowGrip({handlers}: {handlers: ReturnType<typeof useWindowResize>['grip']}) {
  return <span className="canvas-chat-grip" title="Resize" aria-hidden="true" {...handlers}/>;
}
