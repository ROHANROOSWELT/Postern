import { useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";

/**
 * Luminous, silky Apple-inspired atmospheric light canvas.
 * Rich organic color orbs drift calmly behind curved LiquidGlass lenses so
 * Snell's-law SVG refraction and chromatic edge bending are visibly alive.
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
    let px = 0.5;
    let py = 0.35;
    let tx = 0.5;
    let ty = 0.35;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (ms: number) => {
      const t = reducedMotion ? 0 : ms * 0.00028;
      const isDark = themeRef.current === "dark";

      // Gentle pointer inertia for liquid atmosphere parallax
      px += (tx - px) * 0.035;
      py += (ty - py) * 0.035;

      ctx.clearRect(0, 0, width, height);

      // Luminous RAL 7035 / platinum orbs giving LiquidGlass lenses crisp monochrome light to refract
      const orbs = isDark
        ? [
            {
              x: width * (0.16 + Math.sin(t * 0.9) * 0.09 + (px - 0.5) * 0.06),
              y: height * (0.18 + Math.cos(t * 0.7) * 0.08 + (py - 0.5) * 0.05),
              r: Math.max(width, height) * 0.42,
              c0: "rgba(203, 208, 204, 0.16)",
              c1: "rgba(155, 163, 158, 0.07)",
              c2: "rgba(11, 13, 12, 0)",
            },
            {
              x: width * (0.82 + Math.cos(t * 0.75) * 0.08 - (px - 0.5) * 0.05),
              y: height * (0.24 + Math.sin(t * 0.85) * 0.09 + (py - 0.5) * 0.04),
              r: Math.max(width, height) * 0.44,
              c0: "rgba(229, 232, 230, 0.13)",
              c1: "rgba(146, 154, 149, 0.05)",
              c2: "rgba(11, 13, 12, 0)",
            },
            {
              x: width * (0.5 + Math.sin(t * 0.6 + 1.5) * 0.14),
              y: height * (0.82 + Math.cos(t * 0.65) * 0.08),
              r: Math.max(width, height) * 0.46,
              c0: "rgba(180, 187, 182, 0.12)",
              c1: "rgba(120, 128, 123, 0.04)",
              c2: "rgba(11, 13, 12, 0)",
            },
          ]
        : [
            {
              x: width * (0.18 + Math.sin(t * 0.9) * 0.09 + (px - 0.5) * 0.05),
              y: height * (0.16 + Math.cos(t * 0.7) * 0.08 + (py - 0.5) * 0.04),
              r: Math.max(width, height) * 0.42,
              c0: "rgba(203, 208, 204, 0.62)",
              c1: "rgba(180, 187, 182, 0.24)",
              c2: "rgba(236, 239, 237, 0)",
            },
            {
              x: width * (0.84 + Math.cos(t * 0.75) * 0.08 - (px - 0.5) * 0.05),
              y: height * (0.26 + Math.sin(t * 0.85) * 0.08),
              r: Math.max(width, height) * 0.42,
              c0: "rgba(255, 255, 255, 0.7)",
              c1: "rgba(203, 208, 204, 0.22)",
              c2: "rgba(236, 239, 237, 0)",
            },
            {
              x: width * (0.48 + Math.sin(t * 0.55 + 1.2) * 0.14),
              y: height * (0.84 + Math.cos(t * 0.6) * 0.07),
              r: Math.max(width, height) * 0.46,
              c0: "rgba(180, 187, 182, 0.42)",
              c1: "rgba(223, 227, 224, 0.18)",
              c2: "rgba(236, 239, 237, 0)",
            },
          ];

      for (const orb of orbs) {
        const grad = ctx.createRadialGradient(
          orb.x,
          orb.y,
          0,
          orb.x,
          orb.y,
          orb.r,
        );
        grad.addColorStop(0, orb.c0);
        grad.addColorStop(0.5, orb.c1);
        grad.addColorStop(1, orb.c2);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // Silky floating light caustics (give moving refractions behind the navbar & cards)
      ctx.save();
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        const baseY = height * (0.12 + i * 0.48);
        const amp = 34 + i * 18;
        for (let x = 0; x <= width; x += 24) {
          const y =
            baseY +
            Math.sin(x * 0.0026 + t * (1.4 + i * 0.4) + i * 2.1) * amp +
            Math.cos(x * 0.0014 - t * 1.1) * (amp * 0.5);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = isDark
          ? i === 0
            ? "rgba(203, 208, 204, 0.15)"
            : "rgba(229, 232, 230, 0.1)"
          : i === 0
            ? "rgba(91, 100, 95, 0.16)"
            : "rgba(155, 163, 158, 0.18)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();

      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (width > 0 && height > 0) {
        tx = e.clientX / width;
        ty = e.clientY / height;
      }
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
      <canvas ref={canvasRef} className="size-full" />
      <div
        className={
          theme === "dark"
            ? "absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_25%,rgba(11,13,12,0.65)_100%)]"
            : "absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_30%,rgba(203,208,204,0.38)_100%)]"
        }
      />
    </div>
  );
}
