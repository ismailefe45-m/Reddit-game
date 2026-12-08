import './index.css';

import { StrictMode, useEffect, useRef, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';
import { BoardView } from './board';

export const Splash = () => {
  const [init, setInit] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: InitResponse) => setInit(d))
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    if (!init || !canvasRef.current) return;
    const view = new BoardView(canvasRef.current);
    view.setPuzzle(init.puzzle);
    view.stopTutorialPulse();
    view.resize();
    const onResize = () => view.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      view.destroy();
    };
  }, [init]);

  const play = (e: MouseEvent) => requestExpandedMode(e.nativeEvent, 'game');

  return (
    <div className="splash">
      <div className="splash-text">
        <div className="logo">TURNSTILE</div>
        {init ? (
          <>
            <div className="sub">
              #{init.number} · {init.puzzle.difficulty} · par {init.puzzle.par}
            </div>
            <div className="muted">
              {init.stats.players > 0
                ? `${init.stats.players} escaped today${init.stats.parCount ? ` · ${init.stats.parCount} hit par` : ''}`
                : 'Be the first to escape today'}
            </div>
            {init.me && (
              <div className="best">
                You: {init.me.rotations} turns · #{init.me.rank}
                {init.streak > 1 && ` · 🔥${init.streak}`}
              </div>
            )}
          </>
        ) : (
          <div className="sub">{failed ? 'A daily rotating maze' : 'Loading…'}</div>
        )}
        <button className="btn primary" onClick={play}>
          {init?.me ? 'Play again' : 'Play'}
        </button>
      </div>
      <div className="splash-board" onClick={play}>
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
