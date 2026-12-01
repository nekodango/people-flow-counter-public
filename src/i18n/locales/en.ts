import type { MessageSchema } from './ja'

export const en = {
  privacy: {
    label: 'Privacy',
    close: 'Close privacy notice',
  },
  locale: {
    label: 'Language',
    names: {
      ja: '日本語',
      en: 'English',
    },
  },
  camera: {
    heading: 'Camera',
    start: 'Start camera',
    stop: 'Stop camera',
    controls: {
      heading: 'Camera controls',
      detectionOverlay: 'Show detection',
    },
    settings: 'Camera settings',
    select: {
      label: 'Camera',
      placeholder: 'Select a camera',
    },
    facing: {
      label: 'Camera direction',
      front: 'Front',
      rear: 'Rear',
    },
    action: {
      switchFront: 'Switch to the front camera',
      switchRear: 'Switch to the rear camera',
    },
    status: {
      idle: 'Camera has not started',
      requesting: 'Waiting for camera permission',
      active: 'Camera is active',
      switching: 'Switching camera',
      stopped: 'Camera is stopped',
      unavailable: 'Camera is unavailable',
      notInitialized: 'Camera is not initialized yet',
    },
    error: {
      unsupported: 'Camera access is not supported in this browser.',
      insecureContext: 'Open this page over HTTPS or localhost to use the camera.',
      permissionDenied: "Camera access was not allowed. Check this site's browser settings.",
      deviceNotFound: 'No camera was found.',
      deviceBusy: 'The camera may be in use by another app or tab.',
      constraintFailed: 'The camera could not start with the selected settings.',
      deviceDisconnected: 'The active camera was disconnected.',
      unknown: 'An unexpected error occurred while starting the camera.',
    },
  },
  detection: {
    status: {
      waitingForCamera: 'Waiting for the camera to start',
      loading: 'Loading the MoveNet model',
      ready: 'Person detection is ready',
      running: 'Detecting people',
      paused: 'Person detection is paused',
      unavailable: 'Person detection is unavailable',
      disposed: 'Person detection has stopped',
    },
    preparation: {
      camera: 'Preparing camera…',
      detection: 'Preparing person detection…',
      adjusting: 'Optimizing for this device…',
    },
    optimization: {
      inProgress: 'Adjusting person detection…',
      resuming: 'Resuming shortly',
    },
    error: {
      backendUnavailable: 'WebGL for person detection could not be initialized on this device.',
      modelLoadFailed: 'The person detection model could not be loaded. Check your connection.',
      inferenceFailed: 'Person detection stopped. Stop the camera and start it again.',
    },
  },
  counter: {
    heading: 'People Counter',
    in: 'IN',
    out: 'OUT',
    direction: 'IN direction',
    total: 'Total crossings',
    reset: {
      title: 'Reset Counter',
      description: 'Reset the counts to zero?',
      confirm: 'Reset',
    },
  },
  measurement: {
    start: 'Start measurement',
    finish: 'Finish measurement',
    running: 'Measuring',
    runningLock: 'Camera, counting line, and IN/OUT direction cannot be changed while measuring.',
    autoFinish: {
      pageHidden: 'Measurement ended because the page was hidden',
      sourceLost: 'Measurement ended because camera input stopped',
      inferenceFailed: 'Measurement interrupted because person detection stopped',
    },
    result: {
      latest: 'Previous measurement result',
      incompleteCounts: 'Counts cover the period up to the interruption and may be incomplete.',
      startedAt: 'Started',
      endedAt: 'Ended',
      endReason: 'End reason',
      source: 'Input',
      reason: {
        userFinish: 'Ended by user',
        sourceLost: 'Camera input stopped',
        sourceEnded: 'Source ended',
        pageHidden: 'Page hidden',
        inferenceFailed: 'Inference error',
      },
      sourceKind: {
        camera: 'Camera',
        demo: 'Demo',
      },
    },
  },
  line: {
    heading: 'Counting line',
    description: "Counts when a person's reference point at their feet crosses the line.",
    edit: 'Set counting line',
    reverseDirection: 'Reverse IN / OUT direction',
    editing: 'Setting counting line',
    pauseCounting: 'Counting paused',
    preparingToPause: 'Preparing to pause counting',
    gate: {
      preparing: 'You can set the line when preparation is complete.',
      optimizing: 'You can set the line when detection adjustment is complete.',
    },
    guide: {
      draw: 'Drag on the camera view to draw the counting line.',
      continue: 'Keep dragging to the end point.',
      preview: 'Check the line, then use it or cancel.',
      overlayDraw: 'Drag on the video to draw the line.',
      overlayPreview: 'Check the line and select Use this line.',
    },
    confirm: 'Use this line',
    cancel: 'Cancel',
    error: {
      tooShort: 'The line is too short. Draw a longer line.',
      displaySizeChanged: 'The display size changed. Draw the line again.',
    },
    accessibility: {
      editingAwaiting: 'Setting counting line. Drag on the video to draw the line.',
      editingDrawing: 'Setting counting line. Keep dragging to the end point.',
      editingPreview: 'Setting counting line. Check the line and select Use this line.',
      aToBIn: 'Counting line. A to B is IN, and B to A is OUT.',
      bToAIn: 'Counting line. B to A is IN, and A to B is OUT.',
    },
  },
  debug: {
    disclosure: 'Details / Debug',
    detectedPeople: 'People detected',
    skeleton: 'Show skeleton',
    running: 'Running',
    stopped: 'Stopped',
    latest: 'Latest',
    noEvents: 'No events yet',
  },
  common: {
    cancel: 'Cancel',
  },
} satisfies MessageSchema
