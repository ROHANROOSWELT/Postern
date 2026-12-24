import { useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";

interface NodeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
}

/**
 * 60fps theme-adaptive Liquid Telemetry ambient canvas backdrop.
 * Gives LiquidGlass refraction surfaces living organic depth in both dark & light mode.
 */
export function LiquidityBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { theme } = useTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let pointerX = -9999;
    let pointerY = -9999;

    const nodes: NodeParticle[] = [];

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(
        42,
        Math.max(20, Math.floor((width * height) / 44000)),
      );
      nodes.length = 0;
      for (let i = 0; i < targetCount; i++) {
        nodes.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.28,
          vy: (Math.random() - 0.5) * 0.24,
          r: 1.2 + Math.random() * 1.8,
          phase: Math.random() * Math.PI * 2,
        });
      }
    };

    const drawFrame = (timeMs: number) => {
      const t = timeMs * 0.00035;
      const isDark = themeRef.current === "dark";
      ctx.clearRect(0, 0, width, height);

      // 1. Ambient caustic blobs tuned per theme for LiquidGlass refraction
      const blobs = isDark
        ? [
            {
              cx: width * (0.18 + Math.sin(t * 0.9) * 0.06),
              cy: height * (0.16 + Math.cos(t * 0.7) * 0.05),
              rad: Math.max(width, height) * 0.34,
              color: "rgba(138, 224, 92, 0.085)",
              end: "rgba(6, 10, 8, 0)",
            },
            {
              cx: width * (0.84 + Math.cos(t * 0.8) * 0.05),
              cy: height * (0.28 + Math.sin(t * 0.6) * 0.07),
              rad: Math.max(width, height) * 0.32,
              color: "rgba(38, 178, 128, 0.08)",
              end: "rgba(6, 10, 8, 0)",
            },
            {
              cx: width * (0.52 + Math.sin(t * 0.55) * 0.08),
              cy: height * (0.86 + Math.cos(t * 0.65) * 0.05),
              rad: Math.max(width, height) * 0.36,
              color: "rgba(201, 249, 119, 0.055)",
              end: "rgba(6, 10, 8, 0)",
            },
          ]
        : [
            {
              cx: width * (0.18 + Math.sin(t * 0.9) * 0.06),
              cy: height * (0.16 + Math.cos(t * 0.7) * 0.05),
              rad: Math.max(width, height) * 0.34,
              color: "rgba(166, 228, 118, 0.24)",
              end: "rgba(242, 245, 238, 0)",
            },
            {
              cx: width * (0.84 + Math.cos(t * 0.8) * 0.05),
              cy: height * (0.28 + Math.sin(t * 0.6) * 0.07),
              rad: Math.max(width, height) * 0.32,
              color: "rgba(46, 168, 110, 0.14)",
              end: "rgba(242, 245, 238, 0)",
            },
            {
              cx: width * (0.52 + Math.sin(t * 0.55) * 0.08),
              cy: height * (0.86 + Math.cos(t * 0.65) * 0.05),
              rad: Math.max(width, height) * 0.36,
              color: "rgba(182, 234, 130, 0.18)",
              end: "rgba(242, 245, 238, 0)",
            },
          ];

      for (const blob of blobs) {
        const g = ctx.createRadialGradient(
          blob.cx,
          blob.cy,
          0,
          blob.cx,
          blob.cy,
          blob.rad,
        );
        g.addColorStop(0, blob.color);
        g.addColorStop(1, blob.end);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. Harmonic liquidity contour ribbons
      ctx.save();
      for (let w = 0; w < 3; w++) {
        ctx.beginPath();
        const baseY = height * (0.26 + w * 0.27);
        const amp = 24 + w * 12;
        for (let x = 0; x <= width; x += 28) {
          const y =
            baseY +
            Math.sin(x * 0.0032 + t * (1.2 + w * 0.35) + w * 1.4) * amp +
            Math.cos(x * 0.0018 - t * 0.9) * (amp * 0.45);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = isDark
          ? w === 1
            ? "rgba(201, 249, 119, 0.09)"
            : "rgba(74, 222, 128, 0.055)"
          : w === 1
            ? "rgba(31, 107, 53, 0.14)"
            : "rgba(31, 107, 53, 0.08)";
        ctx.lineWidth = w === 1 ? 1.25 : 1;
        ctx.stroke();
      }
      ctx.restore();

      // 3. Telemetry mesh nodes & links
      for (const n of nodes) {
        if (!reducedMotion) {
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < -20) n.x = width + 20;
          if (n.x > width + 20) n.x = -20;
          if (n.y < -20) n.y = height + 20;
          if (n.y > height + 20) n.y = -20;
        }
      }

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (!a) continue;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (!b) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < 25600) {
            const alpha = (1 - Math.sqrt(distSq) / 160) * (isDark ? 0.12 : 0.15);
            ctx.strokeStyle = isDark
              ? `rgba(182, 245, 134, ${alpha.toFixed(3)})`
              : `rgba(31, 107, 53, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      for (const n of nodes) {
        const pdx = n.x - pointerX;
        const pdy = n.y - pointerY;
        const nearPointer = pdx * pdx + pdy * pdy < 32400;
        const pulse = 0.45 + Math.sin(t * 4 + n.phase) * 0.25;
        ctx.fillStyle = isDark
          ? nearPointer
            ? "rgba(201, 249, 119, 0.72)"
            : `rgba(185, 244, 146, ${(pulse * 0.45).toFixed(3)})`
          : nearPointer
            ? "rgba(31, 107, 53, 0.72)"
            : `rgba(31, 107, 53, ${(pulse * 0.35).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, nearPointer ? n.r * 1.45 : n.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Cursor ambient spotlight
      if (pointerX > -1000 && pointerY > -1000) {
        const sg = ctx.createRadialGradient(
          pointerX,
          pointerY,
          0,
          pointerX,
          pointerY,
          240,
        );
        sg.addColorStop(
          0,
          isDark ? "rgba(201, 249, 119, 0.08)" : "rgba(31, 107, 53, 0.09)",
        );
        sg.addColorStop(
          1,
          isDark ? "rgba(6, 10, 8, 0)" : "rgba(242, 245, 238, 0)",
        );
        ctx.fillStyle = sg;
        ctx.fillRect(pointerX - 240, pointerY - 240, 480, 480);
      }

      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
    };

    const onVisibility = () => {
      if (!document.hidden && !reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        window.cancelAnimationFrame(rafId);
      }
    };

    resize();
    rafId = window.requestAnimationFrame(drawFrame);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      <canvas ref={canvasRef} className="size-full opacity-95" />
      <div className="texture-grid absolute inset-0 opacity-65" />
      <div className="texture-noise absolute inset-0 opacity-60" />
      <div
        className={
          theme === "dark"
            ? "absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_25%,rgba(4,7,5,0.72)_100%)]"
            : "absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_30%,rgba(220,230,214,0.45)_100%)]"
        }
      />
    </div>
  );
}
