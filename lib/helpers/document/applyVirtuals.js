'use strict';

const mpath = require('mpath');
const utils = require('../../utils');

module.exports = applyVirtuals;

/**
 * Apply a given schema's virtuals to a given POJO
 *
 * @param {Schema} schema
 * @param {object} obj
 * @param {string[]} [virtuals] optional whitelist of virtuals to apply
 * @param {boolean} [skipFallback] whether a sibling already matched a base schema child path
 * @returns
 */

function applyVirtuals(schema, obj, virtuals, skipFallback = false) {
  if (obj == null) {
    return obj;
  }

  let virtualsForChildren = virtuals;
  let toApply = null;

  if (Array.isArray(virtuals)) {
    virtualsForChildren = [];
    toApply = [];
    for (const virtual of virtuals) {
      if (virtual.length === 1) {
        toApply.push(virtual[0]);
      } else {
        virtualsForChildren.push(virtual);
      }
    }
  }

  if (schema.discriminators && utils.hasOwnKeys(schema.discriminators)) {
    if (Array.isArray(obj)) {
      // Preserve the whitelist fallback decision for paths on the base schema.
      if (virtualsForChildren?.length && !skipFallback) {
        skipFallback = !getChildVirtuals(schema, obj, virtualsForChildren).next().done;
      }
      for (const el of obj) {
        applyVirtuals(schema, el, virtuals, skipFallback);
      }
      return;
    }

    for (const discriminatorKey of Object.keys(schema.discriminators)) {
      const discriminator = schema.discriminators[discriminatorKey];
      const key = discriminator.discriminatorMapping.key;
      const value = discriminator.discriminatorMapping.value;
      if (obj[key] == value) {
        schema = discriminator;
        break;
      }
    }
  }

  let attachedVirtuals = false;
  for (const [childSchema, child, childVirtuals] of getChildVirtuals(schema, obj, virtualsForChildren)) {
    applyVirtuals(childSchema, child, childVirtuals);
    attachedVirtuals = true;
  }
  if (virtualsForChildren?.length && !attachedVirtuals && !skipFallback) {
    applyVirtualsToDoc(schema, obj, virtualsForChildren);
  }
  return applyVirtualsToDoc(schema, obj, toApply);
}

/**
 * Find subdocuments and the virtuals to apply to them
 *
 * @param {Schema} schema subdocument schema
 * @param {object} res subdocument
 * @param {string[]} [virtuals] optional whitelist of virtuals to apply
 */

function* getChildVirtuals(schema, res, virtuals) {
  for (const childSchema of schema.childSchemas) {
    // Subdocuments in a map have path `<map path>.$*`
    const isMap = childSchema.model.path?.endsWith('.$*');
    const _path = isMap ? childSchema.model.path.slice(0, -3) : childSchema.model.path;
    const _schema = childSchema.schema;
    if (!_path) {
      continue;
    }
    let _obj = mpath.get(_path, res);
    if (isMap && _obj != null) {
      // `_obj` is an array of maps if a parent of the map is an array
      _obj = [_obj].flat(Infinity).flatMap(map => map instanceof Map ?
        Array.from(map.values()) :
        Object.values(map ?? {}));
    }
    if (_obj == null || (Array.isArray(_obj) && _obj.flat(Infinity).length === 0)) {
      continue;
    }

    let virtualsForChild = null;
    if (Array.isArray(virtuals)) {
      virtualsForChild = [];
      for (const virtual of virtuals) {
        if (virtual[0] == _path) {
          virtualsForChild.push(virtual.slice(1));
        }
      }

      if (virtualsForChild.length === 0) {
        continue;
      }
    }

    yield [_schema, _obj, virtualsForChild];
  }
}

/**
 * Apply virtuals to a given document.
 *
 * @param {Schema} schema
 * @param {object} doc
 * @param {string[]} [virtuals] optional whitelist of virtuals to apply
 * @returns
 */

function applyVirtualsToDoc(schema, obj, virtuals) {
  if (obj == null || typeof obj !== 'object') {
    return;
  }
  if (Array.isArray(obj)) {
    for (const el of obj) {
      applyVirtualsToDoc(schema, el, virtuals);
    }
    return;
  }

  if (virtuals == null) {
    virtuals = Object.keys(schema.virtuals);
  }
  for (const virtual of virtuals) {
    if (schema.virtuals[virtual] == null) {
      continue;
    }
    const virtualType = schema.virtuals[virtual];
    const sp = Array.isArray(virtual)
      ? virtual
      : virtual.indexOf('.') === -1
        ? [virtual]
        : virtual.split('.');
    let cur = obj;
    for (let i = 0; i < sp.length - 1; ++i) {
      // A nested path can be null or missing in a POJO, unlike in a document
      cur[sp[i]] = cur[sp[i]] ?? {};
      cur = cur[sp[i]];
    }
    let val = virtualType.applyGetters(cur[sp[sp.length - 1]], obj);
    const isPopulateVirtual =
      virtualType.options?.ref || virtualType.options?.refPath;
    if (isPopulateVirtual && val === undefined) {
      if (virtualType.options.justOne) {
        val = null;
      } else {
        val = [];
      }
    }
    cur[sp[sp.length - 1]] = val;
  }
}
