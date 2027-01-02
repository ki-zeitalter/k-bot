/** Names of the methods exposed on the private guest bridge returned by `GUEST_RUNTIME`. */
export type GuestBridgeMethod =
  | "registerObject"
  | "initializeObject"
  | "startActionCall"
  | "finishActionCall"
  | "dispatchObjectEvent"
  | "reportRejection"
  | "resolveWait"
  | "clearActiveContext"
  | "takeNextPendingRoutine"
  | "runPendingRoutine"
  | "cancelWaits"
  | "disableObject";

/**
 * Object Code guest runtime evaluated inside the VM after `VM_HARDENING` has frozen `globalThis`.
 *
 * It builds object handles, own Properties, Part handles, `mission`, `find`, per-object scopes,
 * Object Action settlement, and Object Event / wait / Routine dispatch strictly on top of the
 * frozen `sandbox` primordials and Routine-context tracker, and returns a private closure-backed
 * bridge held only by the host.
 */
export const GUEST_RUNTIME = `
(function createGuestRuntime(host, sandbox, EVENT_CONSTANTS, RESERVED_EVENTS) {
  "use strict";

  const { primordials, charge, routines } = sandbox;
  const {
    freeze: origFreeze,
    defineProperty: origDefineProperty,
    ownKeys: origOwnKeys,
    isArray: origIsArray,
    isFinite: origIsFinite,
    arraySlice: origArraySlice,
    String: origString,
    Boolean: origBoolean,
    Map: origMap,
    Set: origSet,
    Promise: origPromise,
    Error: origError,
    TypeError: origTypeError,
    hasOwn: origHasOwn,
    hypot: origHypot,
    mapGet,
    mapSet,
    mapDelete,
    mapClear,
    mapForEach,
    setHas,
    setAdd,
    stringify,
  } = primordials;

  const MISSION_STARTED = EVENT_CONSTANTS.MISSION_STARTED;
  const ACTION_PERFORMED = EVENT_CONSTANTS.ACTION_PERFORMED;
  const ACTION_REFUSED = EVENT_CONSTANTS.ACTION_REFUSED;

  // Private per-Mission state & bridge (never reachable from globalThis).
  const reservedEventSet = new origSet(RESERVED_EVENTS);
  const objects = new origMap();
  const disabledObjectSet = new origSet();
  const missionObjectIds = new origSet();
  const handles = new origMap();
  const handleIds = new origMap();
  const pendingWaits = new origMap();
  const pendingRoutines = [];
  const refusalSentinel = origFreeze({});
  let activeEntry = null;
  let activeAction = null;

  routines.setIsCurrent(
    (routineId) =>
      activeEntry !== null && activeEntry.currentRoutineId === routineId,
  );

  function formatValue(value) {
    if (typeof value === "string") return value;
    if (
      value === null ||
      value === undefined ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint" ||
      typeof value === "symbol"
    ) {
      return origString(value);
    }
    try {
      return stringify(value);
    } catch {
      return origString(value);
    }
  }

  function formatError(err) {
    try {
      if (err && typeof err === "object") {
        const name = typeof err.name === "string" ? err.name : "Error";
        const message = typeof err.message === "string" ? err.message : origString(err);
        const stack = typeof err.stack === "string" ? err.stack : "";
        return { text: name + ": " + message, stack };
      }
      return { text: origString(err), stack: "" };
    } catch {
      return { text: "Error that cannot be shown as text", stack: "" };
    }
  }

  function reportGuestError(objectId, err) {
    const info = formatError(err);
    charge(info.text.length + info.stack.length);
    host.reportError(objectId, info.text, info.stack);
    return info.text;
  }

  function trackWait(objectId, waitId) {
    // Once an Object Action handler waits for the first time, it is performed and can no longer refuse.
    if (
      activeAction &&
      !activeAction.settled &&
      activeAction.objectId === objectId &&
      routines.currentId() === null
    ) {
      activeAction.settled = true;
    }
    return new origPromise((resolve) => {
      mapSet.call(pendingWaits, waitId, { objectId, resolve });
    });
  }

  /** What an ended Routine gets when it wants to wait: it never goes on. */
  function waitForever() {
    return new origPromise(() => {});
  }

  function validatePlace(place) {
    if (place === null || typeof place !== "object" || origIsArray(place)) {
      throw new origTypeError("moveTo expects a place object");
    }
    const target = {};
    const axes = ["x", "y", "z"];
    for (let i = 0; i < axes.length; i++) {
      const axis = axes[i];
      if (origHasOwn(place, axis) && place[axis] !== undefined) {
        const value = place[axis];
        if (typeof value !== "number" || !origIsFinite(value)) {
          throw new origTypeError(
            "moveTo coordinate '" + axis + "' must be a finite number",
          );
        }
        target[axis] = value;
      }
    }
    return target;
  }

  function serializeValues(values) {
    if (values === undefined) return "{}";
    if (values === null || typeof values !== "object" || origIsArray(values)) {
      throw new origTypeError(
        "Object Event and Object Action values must be a plain object",
      );
    }
    const json = stringify(values);
    return typeof json === "string" ? json : "{}";
  }

  function cloneFrozenValue(value) {
    if (value === null || typeof value !== "object") return value;
    if (origIsArray(value)) {
      const list = [];
      for (let i = 0; i < value.length; i++) {
        list.push(cloneFrozenValue(value[i]));
      }
      return origFreeze(list);
    }
    const copy = {};
    const keys = origOwnKeys(value);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      origDefineProperty(copy, key, {
        value: cloneFrozenValue(value[key]),
        writable: false,
        enumerable: true,
        configurable: false,
      });
    }
    return origFreeze(copy);
  }

  function buildFrozenPayload(values, extra) {
    const payload = {};
    if (values !== null && typeof values === "object") {
      const keys = origOwnKeys(values);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (origHasOwn(extra, key)) continue;
        origDefineProperty(payload, key, {
          value: cloneFrozenValue(values[key]),
          writable: false,
          enumerable: true,
          configurable: false,
        });
      }
    }
    const extraKeys = origOwnKeys(extra);
    for (let i = 0; i < extraKeys.length; i++) {
      const key = extraKeys[i];
      origDefineProperty(payload, key, {
        value: extra[key],
        writable: false,
        enumerable: true,
        configurable: false,
      });
    }
    return origFreeze(payload);
  }

  function clearPendingWaitsFor(objectId) {
    mapForEach.call(pendingWaits, (record, waitId) => {
      if (record.objectId === objectId) mapDelete.call(pendingWaits, waitId);
    });
  }

  function clearPendingRoutinesFor(objectId) {
    for (let i = pendingRoutines.length - 1; i >= 0; i--) {
      if (pendingRoutines[i].objectId === objectId) {
        pendingRoutines.splice(i, 1);
      }
    }
  }

  function registerListenerFor(objectId, name, handler, selfOnly) {
    if (typeof name !== "string" || name.length === 0) {
      throw new origTypeError("The name of an Object Event must be a non-empty string");
    }
    if (typeof handler !== "function") {
      throw new origTypeError("The handler of an Object Event must be a function");
    }
    const entry = mapGet.call(objects, objectId);
    if (!entry || entry.disabled || entry.removed || routines.enteredEnded()) return;
    entry.listeners.push({ name, handler, selfOnly });
    host.registerListener(objectId, name, selfOnly);
  }

  function defineFrozenAccessor(target, name, getter, setter, configurable) {
    origDefineProperty(target, name, {
      get: origFreeze(getter),
      set: setter ? origFreeze(setter) : undefined,
      enumerable: true,
      configurable: origBoolean(configurable),
    });
  }

  function defineOwnPropertyOnHandle(handle, prop) {
    if (prop.type === "reference") {
      const targetId = typeof prop.value === "string" ? prop.value : null;
      defineFrozenAccessor(handle, prop.name, () => {
        if (!targetId || !setHas.call(missionObjectIds, targetId)) return null;
        return mapGet.call(handles, targetId) ?? null;
      });
      return;
    }
    if (prop.type === "references") {
      const targetIds = origIsArray(prop.value)
        ? origArraySlice.call(prop.value)
        : [];
      let cached = null;
      defineFrozenAccessor(handle, prop.name, () => {
        if (cached === null) {
          const list = [];
          for (let i = 0; i < targetIds.length; i++) {
            const id = targetIds[i];
            if (typeof id === "string" && setHas.call(missionObjectIds, id)) {
              const target = mapGet.call(handles, id);
              if (target) list.push(target);
            }
          }
          cached = origFreeze(list);
        }
        return cached;
      });
      return;
    }
    origDefineProperty(handle, prop.name, {
      value: cloneFrozenValue(prop.value),
      writable: false,
      enumerable: true,
      configurable: false,
    });
  }

  function freezePosition(pos) {
    if (!pos) return origFreeze({ x: 0, y: 0, z: 0 });
    return origFreeze({ x: pos.x, y: pos.y, z: pos.z });
  }

  function freezePartLight(light) {
    if (!light) return null;
    return origFreeze({
      color: light.color,
      strength: light.strength,
      range: light.range,
      flashing: light.flashing,
    });
  }

  function validatePartLight(value) {
    if (value === null) return null;
    if (typeof value !== "object" || origIsArray(value)) {
      throw new origTypeError("Part light must be an object or null");
    }
    const color = value.color;
    if (typeof color !== "string" || color.length === 0) {
      throw new origTypeError("Part light color must be a non-empty string");
    }
    const strength = value.strength;
    if (typeof strength !== "number" || !origIsFinite(strength) || strength < 0) {
      throw new origTypeError("Part light strength must be a non-negative finite number");
    }
    const range = value.range;
    if (typeof range !== "number" || !origIsFinite(range) || range < 0) {
      throw new origTypeError("Part light range must be a non-negative finite number");
    }
    const flashing = value.flashing === undefined ? false : value.flashing;
    if (typeof flashing !== "boolean") {
      throw new origTypeError("Part light flashing must be a boolean");
    }
    charge(color.length);
    return { color, strength, range, flashing };
  }

  /** Freezes concise methods so they have no mutable .prototype and cannot be called with new. */
  function freezeMethods(methods) {
    const keys = origOwnKeys(methods);
    for (let i = 0; i < keys.length; i++) {
      origFreeze(methods[keys[i]]);
    }
    return methods;
  }

  function createObjectHandle(objectId, objectName, objectTags, partNames, ownProperties) {
    const frozenTags = origFreeze(
      origIsArray(objectTags) ? origArraySlice.call(objectTags) : [],
    );
    const tagSet = new origSet(frozenTags);

    const methods = freezeMethods({
      on(name, handler) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot register a listener on another object");
        }
        registerListenerFor(objectId, name, handler, true);
      },

      call(actionName, values) {
        if (typeof actionName !== "string" || actionName.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        const valuesJson = serializeValues(values);
        if (!activeEntry || activeEntry.disabled || activeEntry.removed || routines.enteredEnded()) return;
        host.callObjectAction(activeEntry.objectId, objectId, actionName, valuesJson);
      },

      isAvailable(actionName) {
        if (typeof actionName !== "string") {
          throw new origTypeError("The name of an Object Action must be a string");
        }
        if (actionName.length === 0) return false;
        return host.isActionAvailable(objectId, actionName);
      },

      setAvailable(actionName, yesOrNo) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change availability of another object");
        }
        if (typeof actionName !== "string" || actionName.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        if (typeof yesOrNo !== "boolean") {
          throw new origTypeError("setAvailable expects a boolean");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        if (!host.setActionAvailable(objectId, actionName, yesOrNo)) {
          throw new origError('Unknown Object Action "' + actionName + '"');
        }
      },

      remove() {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot remove another object");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        activeEntry.removed = true;
        if (
          activeAction &&
          !activeAction.settled &&
          activeAction.objectId === objectId &&
          routines.currentId() === null
        ) {
          activeAction.settled = true;
        }
        activeEntry.listeners.length = 0;
        mapClear.call(activeEntry.actionHandlers);
        clearPendingWaitsFor(objectId);
        clearPendingRoutinesFor(objectId);
        host.removeObject(objectId);
      },

      playSound(asset) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot play a sound on another object");
        }
        if (typeof asset !== "string" || asset.length === 0) {
          throw new origTypeError("playSound expects a non-empty Asset name");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        charge(asset.length);
        host.playSound(objectId, asset);
      },

      playAnimation(clip) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot play an animation on another object");
        }
        if (typeof clip !== "string" || clip.length === 0) {
          throw new origTypeError("playAnimation expects a non-empty clip name");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        charge(clip.length);
        host.playAnimation(objectId, clip);
      },

      hasTag(tag) {
        if (typeof tag !== "string") {
          throw new origTypeError("hasTag expects a string tag");
        }
        return setHas.call(tagSet, tag);
      },

      distanceTo(other) {
        const otherId = mapGet.call(handleIds, other);
        if (otherId === undefined) {
          throw new origTypeError("distanceTo expects an object");
        }
        const from = host.getObjectPosition(objectId);
        const to = host.getObjectPosition(otherId);
        if (!from || !to) {
          throw new origTypeError("distanceTo expects an object with a position");
        }
        return origHypot(to.x - from.x, to.y - from.y, to.z - from.z);
      },
    });

    function runPartMovement(methodName, actionLabel, seconds, startFn) {
      if (!activeEntry || activeEntry.objectId !== objectId) {
        throw new origTypeError("Cannot " + actionLabel + " a Part of another object");
      }
      if (typeof seconds !== "number" || !origIsFinite(seconds) || seconds < 0) {
        throw new origTypeError(methodName + " expects a non-negative number of seconds");
      }
      if (routines.isReplaced() || activeEntry.removed) return waitForever();
      return trackWait(objectId, startFn(routines.currentId()));
    }

    const partsObj = {};
    for (let i = 0; i < partNames.length; i++) {
      const partName = partNames[i];
      const partHandle = freezeMethods({
        moveTo(place, seconds) {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot move a Part of another object");
          }
          const target = validatePlace(place);
          return runPartMovement("moveTo", "move", seconds, (routineId) =>
            host.startPartMove(objectId, routineId, partName, target, seconds),
          );
        },

        turnTo(angle, seconds) {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot turn a Part of another object");
          }
          if (typeof angle !== "number" || !origIsFinite(angle)) {
            throw new origTypeError("turnTo expects a finite angle in degrees");
          }
          return runPartMovement("turnTo", "turn", seconds, (routineId) =>
            host.startPartTurn(objectId, routineId, partName, angle, seconds),
          );
        },
      });
      defineFrozenAccessor(partHandle, "position", () =>
        freezePosition(host.getPartPosition(objectId, partName)),
      );
      defineFrozenAccessor(partHandle, "rotation", () =>
        host.getPartRotation(objectId, partName) ?? 0,
      );
      defineFrozenAccessor(
        partHandle,
        "light",
        () => freezePartLight(host.getPartLight(objectId, partName)),
        (value) => {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot change a Part's light on another object");
          }
          const validated = validatePartLight(value);
          if (routines.enteredEnded() || activeEntry.removed) return;
          host.setPartLight(objectId, partName, validated);
        },
      );
      partsObj[partName] = origFreeze(partHandle);
    }
    origFreeze(partsObj);

    const handle = {
      id: objectId,
      name: typeof objectName === "string" ? objectName : "",
      tags: frozenTags,
      on: methods.on,
      call: methods.call,
      isAvailable: methods.isAvailable,
      setAvailable: methods.setAvailable,
      playSound: methods.playSound,
      playAnimation: methods.playAnimation,
      remove: methods.remove,
      hasTag: methods.hasTag,
      distanceTo: methods.distanceTo,
      parts: partsObj,
    };
    defineFrozenAccessor(
      handle,
      "position",
      () => freezePosition(host.getObjectPosition(objectId)),
      undefined,
      true,
    );
    defineFrozenAccessor(
      handle,
      "rotation",
      () => host.getObjectRotation(objectId) ?? 0,
      undefined,
      true,
    );
    defineFrozenAccessor(
      handle,
      "visible",
      () => host.getObjectVisible(objectId) ?? false,
      (value) => {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change another object's visible property");
        }
        if (typeof value !== "boolean") {
          throw new origTypeError("visible must be a boolean");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        host.setObjectVisible(objectId, value);
      },
      true,
    );
    defineFrozenAccessor(
      handle,
      "sound",
      () => host.getObjectSound(objectId) ?? null,
      (value) => {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change another object's sound");
        }
        if (value !== null && (typeof value !== "string" || value.length === 0)) {
          throw new origTypeError("sound must be a non-empty Asset name or null");
        }
        if (routines.enteredEnded() || activeEntry.removed) return;
        if (typeof value === "string") charge(value.length);
        host.setObjectSound(objectId, value);
      },
      true,
    );
    if (origIsArray(ownProperties)) {
      for (let i = 0; i < ownProperties.length; i++) {
        defineOwnPropertyOnHandle(handle, ownProperties[i]);
      }
    }
    origFreeze(handle);
    mapSet.call(handles, objectId, handle);
    mapSet.call(handleIds, handle, objectId);
    return handle;
  }

  function getHandle(objectId) {
    const existing = mapGet.call(handles, objectId);
    if (existing) return existing;
    return createObjectHandle(objectId, "", [], [], []);
  }

  const mission = freezeMethods({
    solve() {
      if (!activeEntry || activeEntry.disabled || activeEntry.removed || routines.enteredEnded()) return;
      host.solveMission(activeEntry.objectId);
    },

    fail(reason) {
      if (typeof reason !== "string" || reason.length === 0) {
        throw new origTypeError("mission.fail expects a non-empty string reason");
      }
      if (!activeEntry || activeEntry.disabled || activeEntry.removed || routines.enteredEnded()) return;
      charge(reason.length);
      host.failMission(activeEntry.objectId, reason);
    },
  });
  defineFrozenAccessor(mission, "time", () => host.getMissionTime());
  origFreeze(mission);

  const { find } = freezeMethods({
    find(tag) {
      if (typeof tag !== "string") {
        throw new origTypeError("find expects a string tag");
      }
      const ids = host.findObjectsByTag(tag);
      charge(ids.length);
      const results = [];
      for (let i = 0; i < ids.length; i++) {
        const handle = mapGet.call(handles, ids[i]);
        if (handle) results.push(handle);
      }
      return results;
    },
  });

  function createObjectScope(objectId) {
    const entry = {
      objectId,
      listeners: [],
      actionHandlers: new origMap(),
      currentRoutineId: null,
      disabled: false,
      removed: false,
    };
    mapSet.call(objects, objectId, entry);

    const scopeMethods = freezeMethods({
      on(name, handler) {
        registerListenerFor(objectId, name, handler, false);
      },

      send(name, values) {
        if (typeof name !== "string" || name.length === 0) {
          throw new origTypeError("The name of an Object Event must be a non-empty string");
        }
        if (setHas.call(reservedEventSet, name)) {
          throw new origError('Cannot send predefined Object Event "' + name + '"');
        }
        const valuesJson = serializeValues(values);
        if (routines.enteredEnded() || entry.removed) return;
        host.sendObjectEvent(objectId, name, valuesJson);
      },

      action(name, handler) {
        if (typeof name !== "string" || name.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        if (typeof handler !== "function") {
          throw new origTypeError("The handler of an Object Action must be a function");
        }
        if (entry.disabled || entry.removed || routines.enteredEnded()) return;
        mapSet.call(entry.actionHandlers, name, handler);
      },

      refuse(reason) {
        if (typeof reason !== "string" || reason.length === 0) {
          throw new origTypeError("refuse expects a non-empty string reason");
        }
        if (
          !activeAction ||
          activeAction.settled ||
          activeAction.objectId !== objectId
        ) {
          throw new origTypeError(
            "refuse can only be called in an Object Action handler before it waits",
          );
        }
        if (activeAction.refused === null) {
          activeAction.refused = reason;
        }
        throw refusalSentinel;
      },

      wait(seconds) {
        if (typeof seconds !== "number" || !origIsFinite(seconds)) {
          throw new origTypeError("wait expects a finite number of seconds");
        }
        if (routines.isReplaced() || entry.removed) return waitForever();
        const waitId = host.startWait(objectId, routines.currentId(), seconds);
        return trackWait(objectId, waitId);
      },

      behave(routine) {
        if (typeof routine !== "function") {
          throw new origTypeError("behave expects a function");
        }
        if (routines.enteredEnded() || entry.removed) return;
        const routineId = host.beginRoutine(objectId);
        entry.currentRoutineId = routineId;
        pendingRoutines.push({ objectId, routineId, routine });
      },

      log() {
        if (routines.enteredEnded() || entry.removed) return;
        let text = "";
        for (let i = 0; i < arguments.length; i++) {
          if (i > 0) text += " ";
          text += formatValue(arguments[i]);
        }
        const stack = new origError().stack || "";
        charge(text.length);
        host.log(objectId, text, stack);
      },
    });

    return {
      self: getHandle(objectId),
      on: scopeMethods.on,
      send: scopeMethods.send,
      action: scopeMethods.action,
      refuse: scopeMethods.refuse,
      wait: scopeMethods.wait,
      behave: scopeMethods.behave,
      log: scopeMethods.log,
    };
  }

  // A promise that fails without anyone handling it is reported by the host after the turn.
  function invokeSafely(objectId, fn, arg) {
    try {
      fn(arg);
    } catch (err) {
      reportGuestError(objectId, err);
    }
  }

  function enterObject(objectId, routineId) {
    activeEntry = mapGet.call(objects, objectId) ?? null;
    routines.enter(routineId);
  }

  function failActionCall(callState, targetId, err) {
    if (!callState.settled) {
      callState.settled = true;
      if (err !== refusalSentinel) {
        callState.failed = reportGuestError(targetId, err);
      }
    } else if (err !== refusalSentinel) {
      reportGuestError(targetId, err);
    }
  }

  return origFreeze({
    registerObject(objectId, objectName, objectTags, partNames, ownProperties) {
      setAdd.call(missionObjectIds, objectId);
      createObjectHandle(objectId, objectName, objectTags, partNames, ownProperties);
    },

    initializeObject(objectId, compiledFn) {
      const scope = createObjectScope(objectId);
      enterObject(objectId, null);
      try {
        compiledFn(
          scope.self,
          scope.on,
          scope.send,
          scope.action,
          scope.refuse,
          scope.wait,
          scope.behave,
          scope.log,
          find,
          mission,
          MISSION_STARTED,
          ACTION_PERFORMED,
          ACTION_REFUSED,
        );
      } catch (err) {
        reportGuestError(objectId, err);
      }
    },

    startActionCall(targetId, actionName, callerId, values) {
      if (setHas.call(disabledObjectSet, targetId)) {
        activeAction = {
          objectId: targetId,
          settled: true,
          refused: "Object Code is switched off",
          failed: null,
        };
        return;
      }
      const entry = mapGet.call(objects, targetId);
      const handler =
        entry && !entry.disabled && !entry.removed
          ? mapGet.call(entry.actionHandlers, actionName)
          : undefined;
      if (!handler) {
        activeAction = {
          objectId: targetId,
          settled: true,
          refused: null,
          failed: null,
        };
        return;
      }

      const callState = {
        objectId: targetId,
        settled: false,
        refused: null,
        failed: null,
      };
      activeAction = callState;
      enterObject(targetId, null);

      const actionArg = buildFrozenPayload(values, {
        caller: getHandle(callerId),
      });
      let returned;
      try {
        returned = handler(actionArg);
      } catch (err) {
        failActionCall(callState, targetId, err);
        return;
      }

      if (callState.refused !== null) {
        callState.settled = true;
      }

      if (
        returned !== null &&
        (typeof returned === "object" || typeof returned === "function")
      ) {
        let thenFn;
        try {
          thenFn = returned.then;
        } catch (err) {
          failActionCall(callState, targetId, err);
          return;
        }
        if (typeof thenFn === "function") {
          const onFulfilled = () => {
            if (!callState.settled) callState.settled = true;
          };
          const onRejected = (err) => {
            failActionCall(callState, targetId, err);
          };
          try {
            routines.withOwnRead(thenFn, returned, [onFulfilled, onRejected]);
          } catch (err) {
            failActionCall(callState, targetId, err);
          }
          return;
        }
      }

      callState.settled = true;
    },

    finishActionCall() {
      const callState = activeAction;
      activeAction = null;
      if (!callState) return { status: "performed", reason: "" };
      callState.settled = true;
      if (callState.refused !== null) {
        return { status: "refused", reason: callState.refused };
      }
      if (callState.failed !== null) {
        return { status: "refused", reason: callState.failed };
      }
      return { status: "performed", reason: "" };
    },

    dispatchObjectEvent(objectId, name, senderId, values) {
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled || entry.removed) return;
      const snapshot = origArraySlice.call(entry.listeners);
      const senderHandle = senderId === null ? null : getHandle(senderId);
      const extra = { sender: senderHandle };
      if (name === ACTION_PERFORMED || name === ACTION_REFUSED) {
        extra.caller =
          typeof values.caller === "string" ? getHandle(values.caller) : null;
      }
      const objectEvent = buildFrozenPayload(values, extra);
      for (let i = 0; i < snapshot.length; i++) {
        if (entry.disabled || entry.removed) break;
        const listener = snapshot[i];
        if (listener.name !== name) continue;
        if (listener.selfOnly && senderId !== objectId) continue;
        enterObject(objectId, null);
        invokeSafely(objectId, listener.handler, objectEvent);
      }
    },

    reportRejection(objectId, reason) {
      if (reason === refusalSentinel) return;
      reportGuestError(objectId, reason);
    },

    resolveWait(waitId, objectId, routineId, value) {
      const record = mapGet.call(pendingWaits, waitId);
      if (!record) return;
      mapDelete.call(pendingWaits, waitId);
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled || entry.removed) return;
      if (routineId !== null && entry.currentRoutineId !== routineId) return;
      enterObject(objectId, routineId);
      record.resolve(value);
    },

    clearActiveContext() {
      activeEntry = null;
      routines.enter(null);
    },

    takeNextPendingRoutine() {
      while (pendingRoutines.length > 0) {
        const next = pendingRoutines.shift();
        const entry = mapGet.call(objects, next.objectId);
        if (!entry || entry.disabled || entry.removed) continue;
        if (entry.currentRoutineId !== next.routineId) continue;
        return next;
      }
      return null;
    },

    runPendingRoutine(next) {
      enterObject(next.objectId, next.routineId);
      invokeSafely(next.objectId, next.routine, undefined);
    },

    cancelWaits(waitIds) {
      for (let i = 0; i < waitIds.length; i++) {
        mapDelete.call(pendingWaits, waitIds[i]);
      }
    },

    disableObject(objectId) {
      setAdd.call(disabledObjectSet, objectId);
      if (activeEntry && activeEntry.objectId === objectId) {
        activeEntry = null;
        routines.enter(null);
      }
      const entry = mapGet.call(objects, objectId);
      if (entry) {
        entry.disabled = true;
        entry.listeners.length = 0;
        mapClear.call(entry.actionHandlers);
        mapDelete.call(objects, objectId);
      }
      clearPendingWaitsFor(objectId);
      clearPendingRoutinesFor(objectId);
    },
  });
})
`;
