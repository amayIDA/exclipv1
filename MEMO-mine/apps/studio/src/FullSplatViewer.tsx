import {useEffect, useRef} from 'react';
import {PerspectiveCamera, Vector3} from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

type Props = {
  source: string;
  timing?: {frames: number; fps: number};
  time: React.RefObject<number>;
  reset: number;
  onStats: (text: string) => void;
};

const movementKeys: Record<string, string> = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'down', KeyE: 'up',
};

const movementButtons = [
  ['forward', '↑', 'Move forward'], ['left', '←', 'Move left'],
  ['back', '↓', 'Move backward'], ['right', '→', 'Move right'],
  ['up', 'E', 'Move up'], ['down', 'Q', 'Move down'],
];

export default function FullSplatViewer({source, timing, time, reset, onStats}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLImageElement>(null);
  const heldButtons = useRef(new Set<string>());
  const step = useRef<(direction: string) => void>(() => {});

  useEffect(() => {
    const element = host.current!;
    const image = surface.current!;
    const camera = new PerspectiveCamera(13);
    const controls = new OrbitControls(camera, element);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.rotateSpeed = .38;
    controls.minDistance = .05;
    controls.maxAzimuthAngle = .87;
    controls.minAzimuthAngle = -.87;
    controls.minPolarAngle = Math.PI / 2 - .14;
    controls.maxPolarAngle = Math.PI / 2 + .14;
    controls.target.set(0, 0, -2);
    controls.update();

    const abort = new AbortController();
    let animation = 0;
    let pending = false;
    let lastRequest = '';
    let retryAt = 0;
    let objectUrl: string | undefined;
    let hasPivot = false;
    let sceneScale = 2;
    let lastTick = 0;
    const heldKeys = new Set<string>();
    const moved = new Vector3();
    const forward = new Vector3();
    const right = new Vector3();
    const displacement = new Vector3();
    const nextPosition = new Vector3();

    function move(directions: Set<string>, distance: number) {
      if (!hasPivot) return;
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.set(-forward.z, 0, forward.x);
      const axis = (positive: string, negative: string) =>
        Number(directions.has(positive)) - Number(directions.has(negative));
      displacement.copy(forward).multiplyScalar(axis('forward', 'back'))
        .addScaledVector(right, axis('right', 'left'));
      displacement.y = axis('up', 'down');
      if (!displacement.lengthSq()) return;
      displacement.normalize().multiplyScalar(distance);
      nextPosition.copy(moved).add(displacement);
      const horizontal = Math.hypot(nextPosition.x, nextPosition.z);
      if (horizontal > sceneScale * .85) {
        nextPosition.x *= sceneScale * .85 / horizontal;
        nextPosition.z *= sceneScale * .85 / horizontal;
      }
      nextPosition.y = Math.max(-sceneScale * .4, Math.min(sceneScale * .4, nextPosition.y));
      displacement.copy(nextPosition).sub(moved);
      moved.copy(nextPosition);
      camera.position.add(displacement);
      controls.target.add(displacement);
    }
    step.current = direction => move(new Set([direction]), sceneScale * .04);

    const keyDown = (event: KeyboardEvent) => {
      if (!movementKeys[event.code] || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof HTMLElement &&
            (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)))) return;
      event.preventDefault();
      heldKeys.add(event.code);
    };
    const keyUp = (event: KeyboardEvent) => { heldKeys.delete(event.code); };
    const clearMovement = () => { heldKeys.clear(); heldButtons.current.clear(); };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', clearMovement);
    document.addEventListener('visibilitychange', clearMovement);

    async function draw(query: string) {
      pending = true;
      try {
        const response = await fetch(source + '?' + query, {signal: abort.signal});
        if (!response.ok) throw new Error('Renderer returned ' + response.status);
        const blob = await response.blob();
        if (abort.signal.aborted) return;
        if (!hasPivot) {
          const pivot = Number(response.headers.get('X-Orbit-Pivot'));
          if (pivot > 0) {
            sceneScale = pivot;
            controls.target.set(0, 0, -pivot);
            controls.minDistance = pivot * .85;
            controls.maxDistance = pivot * 1.2;
            controls.update();
            controls.saveState();
          }
          hasPivot = true;
        }
        const next = URL.createObjectURL(blob);
        const decoded = new Image();
        decoded.src = next;
        try {
          await decoded.decode();
          if (!abort.signal.aborted) {
            image.src = next;
            image.dataset.frame = new URLSearchParams(query).get('frame')!;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = next;
            onStats('Full-quality CUDA splats');
          }
        } finally {
          if (next !== objectUrl) URL.revokeObjectURL(next);
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          onStats('Full-quality render failed: ' + error);
          lastRequest = '';
          retryAt = performance.now() + 1000;
        }
      } finally {
        pending = false;
      }
    }

    const identity = camera.quaternion.clone();
    const animate = (now: number) => {
      const elapsed = lastTick ? Math.min(.05, (now - lastTick) / 1000) : 0;
      lastTick = now;
      if (heldKeys.size || heldButtons.current.size) {
        const directions = new Set(heldButtons.current);
        for (const key of heldKeys) directions.add(movementKeys[key]);
        move(directions, sceneScale * .48 * elapsed);
      }
      controls.update();
      animation = requestAnimationFrame(animate);
      if (pending || now < retryAt) return;
      const frame = Math.max(0, Math.min((timing?.frames ?? 13) - 1, Math.floor(time.current * (timing?.fps ?? 10) + 1e-6)));
      const query = new URLSearchParams({frame: String(frame)});
      if (camera.position.lengthSq() > 1e-10 || camera.quaternion.angleTo(identity) > 1e-5) {
        camera.updateMatrixWorld();
        query.set('camera', camera.matrixWorld.elements.map(value => (Math.abs(value) < .000005 ? 0 : value).toFixed(5)).join(','));
      }
      const key = query.toString();
      if (lastRequest !== key) {
        lastRequest = key;
        void draw(key);
      }
    };
    animation = requestAnimationFrame(animate);
    const resetCamera = () => { moved.set(0, 0, 0); controls.reset(); };
    element.addEventListener('dblclick', resetCamera);
    return () => {
      abort.abort();
      cancelAnimationFrame(animation);
      element.removeEventListener('dblclick', resetCamera);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', clearMovement);
      document.removeEventListener('visibilitychange', clearMovement);
      clearMovement();
      step.current = () => {};
      controls.dispose();
      image.removeAttribute('src');
      delete image.dataset.frame;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, timing, time, reset, onStats]);

  return <div className="canvas" ref={host} style={{userSelect:'none', cursor:'grab'}}>
    <img ref={surface} alt="Full-quality MoVieS Gaussian splat" draggable={false}
      style={{width:'100%', height:'100%', objectFit:'contain', display:'block', pointerEvents:'none'}} />
    <div className="splat-movement" role="group" aria-label="Move around the scene">
      <span>WASD to move · Q / E down / up</span>
      <div>
        {movementButtons.map(([direction, symbol, label]) => <button
          key={direction} type="button" aria-label={label} title={label}
          onDoubleClick={event => event.stopPropagation()}
          onPointerDownCapture={event => {
            if (event.button !== 0) return;
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            heldButtons.current.add(direction);
            step.current(direction);
          }}
          onLostPointerCapture={() => heldButtons.current.delete(direction)}
          onPointerUp={() => heldButtons.current.delete(direction)}
          onPointerCancel={() => heldButtons.current.delete(direction)}
          onClick={event => { if (event.detail === 0) step.current(direction); }}
        >{symbol}</button>)}
      </div>
    </div>
  </div>;
}
