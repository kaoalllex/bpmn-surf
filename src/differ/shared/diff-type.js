// Used by both bpmn-differ.js and dmn-differ.js. The colours of each type live in
// DIFF_COLOR_SCHEMES (core/diff-color-schemes.js), keyed by `name`.
class DiffType {
    static ADD = {
        name: 'added'
    }
    static CHANGE = {
        name: 'changed'
    }
    static REMOVE = {
        name: 'removed'
    }
    static MINOR = {
        name: 'minor'
    }
    // BPMN pools and lanes take the stroke colour as a thick border (the marker, see
    // styles.css) instead of the fill, which would bury the changes inside them.
    static STROKED_SHAPE_TYPES = ['bpmn:Participant', 'bpmn:Lane'];
    static STROKED_SHAPE_MARKER = 'diff-stroked-shape';
}
