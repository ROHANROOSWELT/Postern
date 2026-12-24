import {
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { motion } from "motion/react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { useTheme } from "@/lib/theme";
import {
  MATERIALIZE_ANIMATE,
  MATERIALIZE_INITIAL,
  SPRING_CRISP,
} from "@/lib/springs";
import { cn } from "@/lib/utils";

interface LiquidSurfaceProps {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Use true optical SVG Snell's-law refraction via @aceternity/liquid-glass. */
  refract?: boolean;
  radius?: number;
  bevelDepth?: number;
  scale?: number;
  interactive?: boolean;
  materialize?: boolean;
  delay?: number;
}

/**
 * Apple iOS 26-inspired Liquid Glass surface with cursor-tracked bezel
 * specular rim glint and fluid materialize entrance.
 * Renders directly as the grid/flex item so col-span-* and h-full work naturally.
 */
export function LiquidSurface({
  children,
  className,
  contentClassName,
  refract = false,
  radius = 24,
  bevelDepth = 12,
  scale = 34,
  interactive = false,
  materialize = true,
  delay = 0,
}: LiquidSurfaceProps) {
  const { theme } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);

  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = hostRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--glint-x", `${e.clientX - rect.left}px`);
    el.style.setProperty("--glint-y", `${e.clientY - rect.top}px`);
    el.style.setProperty("--glint-opacity", "1");
  };

  const onMouseLeave = () => {
    const el = hostRef.current;
    if (!el) return;
    el.style.setProperty("--glint-opacity", "0");
  };

  if (refract) {
    return (
      <motion.div
        ref={hostRef}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        initial={materialize ? MATERIALIZE_INITIAL : false}
        animate={materialize ? MATERIALIZE_ANIMATE : undefined}
        transition={{ ...SPRING_CRISP, delay }}
        whileTap={interactive ? { scale: 0.98 } : undefined}
        className={cn("relative", className)}
      >
        <LiquidGlass
          radius={radius}
          bevelDepth={bevelDepth}
          scale={scale}
          aberration={4}
          frost={0.65}
          tint={theme === "dark" ? 0.08 : 0.46}
          className="apple-glass-rim size-full shadow-[var(--glass-shadow)]"
          contentClassName={contentClassName}
        >
          {children}
        </LiquidGlass>
      </motion.div>
    );
  }

  return (
    <motion.div
      ref={hostRef}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      initial={materialize ? MATERIALIZE_INITIAL : false}
      animate={materialize ? MATERIALIZE_ANIMATE : undefined}
      transition={{ ...SPRING_CRISP, delay }}
      whileTap={interactive ? { scale: 0.985 } : undefined}
      style={{ borderRadius: radius }}
      className={cn(
        "apple-glass-card apple-glass-rim relative overflow-hidden",
        className,
      )}
    >
      {contentClassName ? (
        <div className={contentClassName}>{children}</div>
      ) : (
        children
      )}
    </motion.div>
  );
}
