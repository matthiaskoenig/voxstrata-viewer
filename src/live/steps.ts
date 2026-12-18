// What the panel of a run in the browser shows of each step, taken with the step's files. The
// worker of a run posts what the panel shows of a step, then the step's files (`chunks`), then how
// far the store is written; the page holds the panel's message until the files are in the store and
// takes it in that event. A stop, which ends the worker between any two of its messages, leaves the
// panel the output times the store holds, which the viewer shows.

/** The panel's messages of the steps of one run, `take`n as their files arrive. */
export interface HeldSteps<S> {
  /** The panel's message of the step whose files come next. */
  hold(step: S): void
  /** The files of the step are in the store: the message held is taken. */
  stored(): void
}

/** The steps of a run, each `take`n with its files. */
export function heldSteps<S>(take: (step: S) => void): HeldSteps<S> {
  let held: { step: S } | undefined
  return {
    hold(step) {
      held = { step }
    },
    stored() {
      if (!held) return
      const { step } = held
      held = undefined
      take(step)
    },
  }
}
