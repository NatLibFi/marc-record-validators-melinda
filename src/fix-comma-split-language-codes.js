import {fieldToString, nvdebug} from './utils.js';
import createDebugLogger from 'debug';

// Fix comma-split 3-letter ISO 639-2 language codes in 041$ab.
//
// Repairs 041 subfields where a comma has split a 3-letter language code
// across subfield tags (root cause: an upstream converter inserted $$a tags
// at fixed 3-character positions in a comma-separated code string, so commas
// counted as characters and shifted the split points).
//
// The fix works on the parsed subfields of a 041 field (subfields $a and $b
// only), applying shape-guarded rules repeatedly until the field is stable:
//
//  1. Pattern 1: a subfield value starts with a comma + 2 letters
//     (`$$a,XX`) and the next subfield value starts with a letter: the first
//     letter of the next value belongs to this one:
//     `$$a,XX$$aY...` => `$$aXXY...` (e.g. `$$a,fr$$ae` => `$$afre`).
//  2. Pattern 1, letter-shifted form: a subfield value starts with a comma +
//     1 letter (with optional space: `$$a, X`) and the next subfield value
//     starts with 2 letters:
//     `$$a,X$$aYY...` => `$$aXYY...` (e.g. `$$a, p$$aol` => `$$apol`).
//  3. Pattern 2: a subfield value ends with a letter + comma (`...X,`) and
//     the next subfield value is exactly 2 letters: the letter belongs to
//     the next code:
//     `$$a...X,$$aYY` => `$$a...$$aXYY` (e.g. `$$aeng$$ag,$$aer` => `$$aeng$$ager`).
//  4. A subfield whose value is only a comma (leftover from a merge above)
//     is removed.
//  5. A trailing `, ` or `,` at the end of the field content is stripped.
//
// All rules require a comma inside a 041 $a/$b subfield value, which never
// occurs in clean data, so clean fields pass through unchanged.
//
// Author(s): Minttu Hurme

const debug = createDebugLogger('@natlibfi/marc-record-validators-melinda:fix-comma-split-language-codes');
const debugDev = debug.extend('dev');

const description = 'Fix comma-split 3-letter language codes in 041';

const RELEVANT_SUBFIELD_CODES = ['a', 'b'];

// eslint-disable-next-line max-lines-per-function
export default function () {

  return {description, validate, fix};

  function fix(record) {
    nvdebug('FIX', debugDev);
    const res = {message: [], fix: [], valid: true};

    record.get('041').forEach(f => fixField041(f, res));

    return res;
  }

  function validate(record) {
    const res = {message: [], valid: true};

    record.get('041').forEach(f => validateField041(f, res));

    res.valid = res.message.length === 0;
    return res;
  }

  function validateField041(field, res) {
    if (!isFieldRelevant(field)) {
      return;
    }

    const clonedField = structuredClone(field);
    if (!fixField041Subfields(clonedField)) {
      return;
    }

    res.message.push(`${fieldToString(field)} => ${fieldToString(clonedField)}`);
  }

  function fixField041(field, res) {
    if (!isFieldRelevant(field)) {
      return;
    }

    const originalString = fieldToString(field);
    if (!fixField041Subfields(field)) {
      return;
    }

    const msg = `${originalString} => ${fieldToString(field)}`;
    res.message.push(msg);
    res.fix.push(msg);
  }

  // Fields with a language scheme in $2 are skipped, like in fix-language-codes.
  function isFieldRelevant(field) {
    return field.subfields.some(sf => RELEVANT_SUBFIELD_CODES.includes(sf.code))
      && field.subfields.every(sf => sf.code !== '2');
  }

  // Applies the repair rules to the field's subfields (in place) repeatedly
  // until nothing changes anymore. Returns true if the field was modified.
  function fixField041Subfields(field) {
    let changed = false;
    let changedNow;
    do {
      changedNow = applyOneRule(field);
      if (changedNow) {
        nvdebug(`CHANGED: ${fieldToString(field)}`, debugDev);
      }
      changed = changed || changedNow;
    } while (changedNow);
    return changed;
  }

  // Tries the rules at every subfield position; applies the first one that
  // matches. Returns true if a rule was applied.
  function applyOneRule(field) {
    const subfields = field.subfields;
    for (let i = 0; i < subfields.length - 1; i++) {
      const subfield = subfields[i];
      const next = subfields[i + 1];
      if (!RELEVANT_SUBFIELD_CODES.includes(subfield.code) || subfield.code !== next.code) {
        continue;
      }

      // Pattern 1: comma + 2 letters; the next value contributes its first letter.
      let match = subfield.value.match(/^, ?([a-z]{2})$/u);
      if (match !== null && /^[a-z]/u.test(next.value)) {
        subfield.value = `${match[1]}${next.value[0]}`;
        next.value = next.value.substring(1);
        if (next.value === '') {
          subfields.splice(i + 1, 1);
        }
        return true;
      }

      // Pattern 1, letter-shifted form: comma + 1 letter; the next value
      // contributes its first two letters.
      match = subfield.value.match(/^, ?([a-z])$/u);
      if (match !== null && /^[a-z]{2}/u.test(next.value)) {
        subfield.value = `${match[1]}${next.value.substring(0, 2)}`;
        next.value = next.value.substring(2);
        if (next.value === '') {
          subfields.splice(i + 1, 1);
        }
        return true;
      }

      // Pattern 2: trailing letter + comma; the next value is exactly 2 letters.
      match = subfield.value.match(/^(.*?)([a-z]),$/u);
      if (match !== null && /^[a-z]{2}$/u.test(next.value)) {
        subfield.value = match[1];
        next.value = `${match[2]}${next.value}`;
        if (subfield.value === '') {
          subfields.splice(i, 1);
        }
        return true;
      }

      // Leftover subfield containing only a comma (removed; it may also be
      // the last subfield of the field).
      if (/^, ?$/u.test(subfield.value)) {
        subfields.splice(i, 1);
        return true;
      }
    }

    // Trailing comma at the very end of the field content.
    const last = subfields[subfields.length - 1];
    if (last && RELEVANT_SUBFIELD_CODES.includes(last.code) && /, ?$/u.test(last.value)) {
      last.value = last.value.replace(/, ?$/u, '');
      if (last.value === '') {
        subfields.splice(subfields.length - 1, 1);
      }
      return true;
    }

    return false;
  }

}
