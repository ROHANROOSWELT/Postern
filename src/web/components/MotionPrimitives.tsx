import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { motion, useSpring } from "motion/react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { cn } from "@/lib/utils";

/**
 * Interactive telemetry card with cursor-tracked radial emerald sheen
 * and optional precision corner brackets.
 */
export function SpotlightPanel({
  children,
  className,
  brackets = true,
  activeFrame = false,
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  brackets?: boolean;
  activeFrame?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
    el.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
    el.style.setProperty("--spot-opacity", "1");
  };

  const handleLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--spot-opacity", "0");
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      className={cn(
        "telemetry-panel rounded-2xl transition-colors duration-200",
        brackets && "corner-brackets",
        activeFrame && "conic-emerald-frame",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * Tactile, shimmer-sweeping magnetic button with optional Aceternity LiquidGlass shell.
 */
export function LiquidActionButton({
  children,
  className,
  variant = "primary",
  liquid = false,
  disabled,
  onClick,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "glass" | "danger" | "subtle";
  liquid?: boolean;
}) {
  const mx = useSpring(0, { stiffness: 360, damping: 24, mass: 0.45 });
  const my = useSpring(0, { stiffness: 360, damping: 24, mass: 0.45 });

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.14;
    const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.18;
    mx.set(Math.max(-6, Math.min(6, dx)));
    my.set(Math.max(-4, Math.min(4, dy)));
  };

  const onLeave = () => {
    mx.set(0);
    my.set(0);
  };

  const isFullWidth = Boolean(className?.includes("w-full"));
  const isFlexGrow = Boolean(className?.includes("flex-1"));
  const resolvedRadius = className?.includes("rounded-full")
    ? 999
    : className?.includes("rounded-2xl")
      ? 16
      : 14;
  const radiusClass =
    resolvedRadius === 999
      ? "rounded-full"
      : resolvedRadius === 16
        ? "rounded-2xl"
        : "rounded-[14px]";

  const variantClasses = {
    primary: liquid
      ? "bg-primary text-primary-foreground border-0 shadow-[0_8px_24px_-6px_rgba(31,107,53,0.55)] hover:brightness-105"
      : "bg-primary text-primary-foreground border border-primary/80 shadow-[0_8px_24px_-6px_rgba(31,107,53,0.55)] hover:brightness-105",
    glass: liquid
      ? "bg-transparent text-foreground border-0 hover:bg-primary/10"
      : "bg-transparent text-foreground border border-primary/25 hover:border-primary/55 hover:bg-primary/10",
    danger: liquid
      ? "bg-destructive/15 text-destructive border-0 hover:bg-destructive/25"
      : "bg-destructive/15 text-destructive border border-destructive/35 hover:bg-destructive/25",
    subtle: liquid
      ? "bg-secondary/75 text-secondary-foreground border-0 hover:text-foreground"
      : "bg-secondary/75 text-secondary-foreground border border-border hover:border-primary/35 hover:text-foreground",
  }[variant];

  const buttonNode = (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "btn-shimmer inline-flex h-11 cursor-pointer items-center justify-center gap-2 px-5 text-sm font-semibold tracking-tight transition-all disabled:pointer-events-none",
        radiusClass,
        variantClasses,
        liquid && "w-full",
        !liquid && "active:scale-[0.98] disabled:opacity-45",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );

  return (
    <motion.div
      style={{ x: mx, y: my }}
      whileTap={disabled ? undefined : { scale: 0.975 }}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      className={cn(
        "inline-flex",
        isFullWidth && "w-full",
        isFlexGrow && "flex-1",
      )}
    >
      {liquid ? (
        <LiquidGlass
          radius={resolvedRadius}
          bevelDepth={resolvedRadius === 999 ? 10 : 9}
          scale={24}
          aberration={3}
          frost={0.55}
          tint={variant === "primary" ? 0.04 : 0.08}
          className={cn(
            "w-full border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]",
            radiusClass,
            disabled && "opacity-50",
          )}
        >
          {buttonNode}
        </LiquidGlass>
      ) : (
        buttonNode
      )}
    </motion.div>
  );
}

/**
 * Smooth spring-interpolated tabular readout for financial numbers.
 */
export function AnimatedMetric({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  fallback = "—",
  active = true,
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  fallback?: string;
  active?: boolean;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    if (!active) return;
    const from = prevRef.current;
    const to = value;
    prevRef.current = to;
    if (from === to) {
      setDisplay(to);
      return;
    }
    const start = performance.now();
    const duration = 520;
    let raf = 0;

    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      // Cubic ease-out for crisp financial readout settle
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (to - from) * eased);
      if (p < 1) {
        raf = requestAnimationFrame(step);
      } else {
        setDisplay(to);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, active]);

  if (!active) {
    return <span className={cn("tabular-nums", className)}>{fallback}</span>;
  }

  const formatted = display.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <span className={cn("tabular-nums", className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/**
 * Compact mono telemetry tag used on section rails.
 */
export function TelemetryTag({
  code,
  children,
  pulse = false,
}: {
  code?: string;
  children: ReactNode;
  pulse?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/8 px-2.5 py-1 font-mono text-[11px] font-medium tracking-wider text-primary uppercase">
      {pulse ? (
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
          <span className="relative inline-flex size-2 rounded-full bg-primary" />
        </span>
      ) : null}
      {code ? <span className="text-primary/60">{code}</span> : null}
      <span>{children}</span>
    </span>
  );
}
