import type { Transition } from "motion/react";

/**
 * Apple WWDC Fluid Interfaces spring calibration mapped to Motion.
 * - SPRING_CRISP: critically damped (no bounce) for sheets, drawers, page transitions.
 * - SPRING_LIQUID: subtle physical overshoot for sliding glass lenses & Dynamic Island morphs.
 * - SPRING_PRESS: instant tactile press-down compression.
 */
export const SPRING_CRISP: Transition = {
  type: "spring",
  bounce: 0,
  duration: 0.36,
};

export const SPRING_LIQUID: Transition = {
  type: "spring",
  bounce: 0.22,
  duration: 0.48,
};

export const SPRING_SNAPPY: Transition = {
  type: "spring",
  bounce: 0.12,
  duration: 0.3,
};

export const MATERIALIZE_INITIAL = {
  opacity: 0,
  scale: 0.975,
  y: 10,
  filter: "blur(8px)",
};

export const MATERIALIZE_ANIMATE = {
  opacity: 1,
  scale: 1,
  y: 0,
  filter: "blur(0px)",
};

export const MATERIALIZE_EXIT = {
  opacity: 0,
  scale: 0.985,
  y: -6,
  filter: "blur(6px)",
};
