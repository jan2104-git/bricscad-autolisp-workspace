;; ==========================================================================
;; BricsCAD AutoLISP Layout Automation Engine - Phase 1
;; File: layout-manager.lsp
;; Description: Prepares drawing layout structure by removing existing paper 
;;              space layouts and creating a fresh, ordered list of layouts.
;; Compatibility: Fully compatible with BricsCAD V20+ and AutoCAD
;; ==========================================================================

;; Load Visual LISP ActiveX Support
(vl-load-com)

;; ==========================================================================
;; FUNCTION: SetCustomDwgProp
;; Description: Sets or updates a custom property (Drawing Properties > Custom tab).
;;              NOTE: SummaryInfo has no SetCustomProperty/AddCustomProperty methods —
;;              the real ActiveX API is AddCustomInfo (new key) and GetCustomByIndex /
;;              SetCustomByIndex (existing key, found by scanning NumCustomInfo entries).
;; Arguments:   key (STR) - Name of the custom property.
;;              val (STR) - Value of the custom property.
;; Returns:     None
;; ==========================================================================
(defun SetCustomDwgProp (key val / acadObj doc sumInfo count i foundIdx nameVar valVar vName)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq foundIdx -1)
  (setq count (vl-catch-all-apply 'vla-get-NumCustomInfo (list sumInfo)))
  (if (not (vl-catch-all-error-p count))
    (progn
      (setq i 0)
      (while (< i count)
        (setq nameVar (vlax-make-variant "" vlax-vbString))
        (setq valVar (vlax-make-variant "" vlax-vbString))
        (vl-catch-all-apply 'vla-GetCustomByIndex (list sumInfo i nameVar valVar))
        (setq vName (vl-catch-all-apply 'vlax-variant-value (list nameVar)))
        (if (and (not (vl-catch-all-error-p vName)) vName (= (strcase vName) (strcase key)))
          (setq foundIdx i)
        )
        (setq i (1+ i))
      )
    )
  )
  (if (>= foundIdx 0)
    (vl-catch-all-apply 'vla-SetCustomByIndex (list sumInfo foundIdx key val))
    (vl-catch-all-apply 'vla-AddCustomInfo (list sumInfo key val))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetStandardDwgProp
;; Description: Sets a standard drawing property (Title, Author, Subject, Keywords, Comments).
;; Arguments:   propName (STR) - Property to set ("Title", "Author", "Subject", "Keywords", "Comments").
;;              val (STR) - Value to set.
;; Returns:     None
;; ==========================================================================
(defun SetStandardDwgProp (propName val / acadObj doc sumInfo result)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq result
    (cond
      ((= (strcase propName) "TITLE") (vl-catch-all-apply 'vla-put-Title (list sumInfo val)))
      ((= (strcase propName) "AUTHOR") (vl-catch-all-apply 'vla-put-Author (list sumInfo val)))
      ((= (strcase propName) "SUBJECT") (vl-catch-all-apply 'vla-put-Subject (list sumInfo val)))
      ((= (strcase propName) "KEYWORDS") (vl-catch-all-apply 'vla-put-Keywords (list sumInfo val)))
      ((= (strcase propName) "COMMENTS") (vl-catch-all-apply 'vla-put-Comments (list sumInfo val)))
    )
  )
  (if (vl-catch-all-error-p result)
    (LogMsg (strcat "\n[DWGPROPS] FAILED to set " propName ": " (vl-catch-all-error-message result)))
  )
  (princ)
)

;; ==========================================================================
;; VERIFICATION REPORT — collects status lines from the higher-risk/newer generation steps
;; (block library imports, table row writes) as MAIN runs, then writes them to
;; verification_report.txt next to the drawing. Lets you scan one file for what happened instead
;; of eyeballing every sheet after each run.
;; ==========================================================================
(setq *RunLog* '())

(defun LogMsg (msg / )
  (setq *RunLog* (cons msg *RunLog*))
  (princ msg)
  (princ)
)

;; Creates a layer (if it doesn't already exist) with the given color index — used to keep SLD
;; symbols/wires on their own layers (E-SLD-SYMBOLS/E-SLD-WIRES).
(defun EnsureLayerExists (layerName colorIndex / acadObj doc layers existing)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layers (vla-get-layers doc))
  (setq existing (vl-catch-all-apply 'vla-item (list layers layerName)))
  (if (vl-catch-all-error-p existing)
    (vl-catch-all-apply
      '(lambda ()
         (setq existing (vla-add layers layerName))
         (vla-put-color existing colorIndex)
       )
    )
  )
  (princ)
)

;; Erases every entity on the given layer, across every layout AND model space (Layouts
;; includes a "Model" entry whose .Block is ModelSpace) — run before redrawing the SLD so a
;; regenerate never leaves stale/duplicate symbols or wires behind.
(defun PurgeLayerEntities (layerName / acadObj doc lay ent entLayer toDelete e)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (vlax-for lay (vla-get-layouts doc)
    (setq toDelete '())
    (vl-catch-all-apply
      '(lambda ()
         (vlax-for ent (vla-get-block lay)
           (setq entLayer (vl-catch-all-apply 'vla-get-layer (list ent)))
           (if (and entLayer (not (vl-catch-all-error-p entLayer)) (= (strcase entLayer) (strcase layerName)))
             (setq toDelete (cons ent toDelete))
           )
         )
       )
    )
    (foreach e toDelete (vl-catch-all-apply 'vla-delete (list e)))
  )
  (princ)
)

;; Imports a block DEFINITION from a shared library .dwg (local or network/UNC path) into the
;; current drawing if it isn't already defined here — lets every project pull SLD symbols from
;; one maintained library file instead of requiring each project to start from scratch.
(defun EnsureBlockAvailable (blockName libraryPath / acadObj doc docs srcDoc srcBlocks defn objArr openErr copyErr)
  (cond
    ((or (not blockName) (= blockName ""))
     (princ)
    )
    ((BlockExists blockName)
     (LogMsg (strcat "\n[SLD] NOTE: Block '" blockName "' already exists in this drawing — reusing it as-is, NOT re-imported from '" libraryPath "'. If it looks wrong/empty, that pre-existing definition (not your library file) is the problem — purge it and regenerate."))
    )
    ((or (not libraryPath) (= libraryPath "") (not (findfile libraryPath)))
     (LogMsg (strcat "\n[SLD] MISSING: Block '" blockName "' not in drawing, and library path is missing/invalid: '" libraryPath "'."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq docs (vla-get-documents acadObj))
     (setq srcDoc nil)
     (setq openErr (vl-catch-all-apply '(lambda () (setq srcDoc (vla-open docs libraryPath :vlax-true)))))
     (if (vl-catch-all-error-p openErr)
       (LogMsg (strcat "\n[SLD] ERROR: vla-open failed for library '" libraryPath "' — " (vl-catch-all-error-message openErr)))
     )
     (if srcDoc
       (progn
         (setq srcBlocks (vla-get-blocks srcDoc))
         (setq defn nil)
         (vl-catch-all-apply '(lambda () (setq defn (vla-item srcBlocks blockName))))
         (if defn
           (progn
             (setq objArr (vlax-make-safearray vlax-vbObject (cons 0 0)))
             (vlax-safearray-put-element objArr 0 defn)
             (setq copyErr (vl-catch-all-apply '(lambda () (vla-copyobjects srcDoc (vlax-make-variant objArr) (vla-get-blocks doc)))))
             (cond
               ((vl-catch-all-error-p copyErr)
                (LogMsg (strcat "\n[SLD] ERROR: CopyObjects failed for block '" blockName "' — " (vl-catch-all-error-message copyErr)))
               )
               ((BlockExists blockName)
                (LogMsg (strcat "\n[SLD] OK: Imported block '" blockName "' from library."))
               )
               (t
                (LogMsg (strcat "\n[SLD] ERROR: CopyObjects ran without error but block '" blockName "' still not present in this drawing after import."))
               )
             )
           )
           (LogMsg (strcat "\n[SLD] MISSING: Block '" blockName "' not found inside library file '" libraryPath "' — check the exact name in that file's Blocks panel (case/spacing must match exactly)."))
         )
         (vl-catch-all-apply 'vla-close (list srcDoc :vlax-false))
       )
       (if (not (vl-catch-all-error-p openErr))
         (LogMsg (strcat "\n[SLD] ERROR: Could not open block library at '" libraryPath "' (no error thrown, but no document returned)."))
       )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; MODEL-SPACE EQUIPMENT SLD — draws the manual Equipment Details graph (E-03's sldEquipment,
;; kind + connectedToId) directly into ModelSpace, once per drawing (model space is shared
;; across every sheet, unlike paper space).
;; ==========================================================================

;; Builds a 3D point safearray — tiny helper used throughout the bbox-aware placement code
;; below to cut down on repetition.
(defun Pt3 (x y / pt)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  pt
)

;; Drops a small visible marker (X-shaped POINT with PDMODE 3) at a computed connection
;; coordinate — a debugging aid so a declared endpoint's math can be visually checked against
;; where the real block geometry actually ends up, independent of whether the block itself
;; imported correctly.
(defun MarkSldPoint (x y / acadObj doc space pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (vl-catch-all-apply '(lambda () (setvar "PDMODE" 3)))
  (vl-catch-all-apply '(lambda () (setvar "PDSIZE" 6)))
  (setq pt (vlax-3d-point (list x y 0.0)))
  (vl-catch-all-apply '(lambda () (vla-addpoint space pt)))
  (princ)
)

;; Queries an inserted entity's REAL model-space bounding box (min/max corners) — the whole
;; point of the node-touching system below: instead of guessing a block's size ahead of time,
;; ask BricsCAD for its actual size after insertion, so spacing/overlap and where the next
;; child attaches are both driven by real geometry.
(defun GetEntityBBox (ent / vlaObj minPt maxPt minList maxList result)
  (setq result nil)
  (if ent
    (vl-catch-all-apply
      '(lambda ()
         (setq vlaObj (vlax-ename->vla-object ent))
         (vla-GetBoundingBox vlaObj 'minPt 'maxPt)
         (setq minList (vlax-safearray->list (vlax-variant-value minPt)))
         (setq maxList (vlax-safearray->list (vlax-variant-value maxPt)))
         (setq result (list (car minList) (cadr minList) (car maxList) (cadr maxList))) ; (minX minY maxX maxY)
       )
    )
  )
  result
)

;; Per-run cache of each placed node's real bbox, keyed by its Equipment Details node id — reset
;; at the start of InsertEquipmentSldDiagram. A child looks up its parent's entry here to find
;; the exact point to touch.
(setq *SldNodeBBox* '())

(defun GetSldNodeBBox (nodeId / entry)
  (setq entry (assoc nodeId *SldNodeBBox*))
  (if entry (cdr entry) nil)
)

(defun StoreSldNodeBBox (nodeId bbox)
  (setq *SldNodeBBox* (cons (cons nodeId bbox) *SldNodeBBox*))
  (princ)
)

;; Inserts an already-available block by name into ModelSpace at (x,y) and returns the new
;; block reference (or nil on failure) — no logging/property-setting here, that's the caller's
;; job once it knows the entity's real position after the bbox-touch adjustment.
(defun InsertEquipmentSldBlockRefRaw (blockName x y scale / acadObj doc space blockRef)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq blockRef nil)
  (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock space (Pt3 x y) blockName scale scale scale 0.0))))
  (if blockRef (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS")))
  blockRef
)

;; Same, but inserting a whole standalone .dwg FILE as the block source (defines a new block
;; named after the file the first time it's used, in addition to placing this instance).
(defun InsertEquipmentSldBlockRefFromFileRaw (filePath x y scale / acadObj doc space blockRef)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq blockRef nil)
  (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock space (Pt3 x y) filePath scale scale scale 0.0))))
  (if blockRef (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS")))
  blockRef
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldNode
;; Description: Places ONE equipment node so it directly touches its parent — no connecting
;;              wire at all. If parentId names an already-placed node, this node's real TOP
;;              edge is moved to land exactly on the parent's real BOTTOM edge (offsetX shifts
;;              it left/right off the parent's center, e.g. to fan out multiple children so
;;              they don't overlap each other). Root nodes (no parent) start at (offsetX, rootY).
;;              Real blocks get their exact size via GetEntityBBox after insertion; a
;;              placeholder shape (no block configured) uses an analytic size instead since we
;;              drew its geometry ourselves and already know it.
;; Arguments:   nodeId/kind/blockName/filePath/libraryPath/scale/propValue/labelText (STR/REAL),
;;              offsetX (REAL) - horizontal shift off the parent's center (or absolute X for a
;;              root), parentId (STR or "") - nodeId of the upstream node this touches,
;;              rootY (REAL) - top-anchor Y for a root node.
;; ==========================================================================
;; hasInput/hasOutput (T or nil) gate whether inputDx/inputDy/outputDx/outputDy are real declared
;; endpoint offsets (from sldBlocks.json, measured in each block's own Block Editor) or just
;; unused placeholders — when a declared value isn't available for a kind, this transparently
;; falls back to the bounding-box-touch behavior instead.
(defun InsertEquipmentSldNode (nodeId kind blockName filePath libraryPath offsetX parentId rootY scale propValue labelText
                                hasInput inputDx inputDy hasOutput outputDx outputDy attrPairs
                                / parentEntry parentOutX parentOutY px py blockRef effectiveName bbox shiftY r labelY finalX finalY declOutX declOutY exactMath)
  (setq parentEntry (if (and parentId (/= parentId "")) (GetSldNodeBBox parentId) nil))
  (setq exactMath nil)
  (if parentEntry
    (progn
      ;; Parent's real attachment point: its own declared output point if it has one, else the
      ;; center of its measured bounding-box bottom edge.
      (if (and (nth 4 parentEntry) (nth 5 parentEntry))
        (progn (setq parentOutX (nth 4 parentEntry)) (setq parentOutY (nth 5 parentEntry)))
        (progn (setq parentOutX (/ (+ (nth 0 parentEntry) (nth 2 parentEntry)) 2.0)) (setq parentOutY (nth 1 parentEntry)))
      )
      (if hasInput
        (progn
          ;; Exact math: this node's insertion point = parent's real terminal minus this node's
          ;; own declared offset to ITS terminal — no bbox measurement needed to find the spot.
          (setq px (- parentOutX inputDx))
          (setq py (- parentOutY inputDy))
          (setq exactMath T)
          ;; Debug marker at the parent's real terminal — this node's own terminal (px+inputDx,
          ;; py+inputDy) should land exactly on top of it once inserted; if the block ends up
          ;; visually offset from this marker, the block's INSERTION BASE POINT (not this math)
          ;; is the problem — see the [SLD-EQ] ENDPOINT-CHECK log line this call also prints.
          (MarkSldPoint parentOutX parentOutY)
          (LogMsg (strcat "\n[SLD-EQ] ENDPOINT-CHECK: '" nodeId "' parent terminal=(" (rtos parentOutX 2 4) "," (rtos parentOutY 2 4) ") -> insertion=(" (rtos px 2 4) "," (rtos py 2 4) ")."))
        )
        (progn
          (setq px (+ parentOutX offsetX)) ; fan-out offset from parent's real center
          (setq py parentOutY)              ; this node's top edge lands on parent's real bottom edge
        )
      )
    )
    (progn
      (setq px offsetX)
      (setq py rootY)
    )
  )

  (setq blockRef nil)
  (setq effectiveName blockName)
  (cond
    ((and blockName (/= blockName ""))
     (EnsureBlockAvailable blockName libraryPath)
     (if (BlockExists blockName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw blockName px py scale))
       (LogMsg (strcat "\n[SLD-EQ] SKIPPED: Block '" blockName "' still not available — insert skipped."))
     )
    )
    ((and filePath (/= filePath ""))
     (setq effectiveName (vl-filename-base filePath))
     (if (BlockExists effectiveName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw effectiveName px py scale))
       (if (findfile filePath)
         (setq blockRef (InsertEquipmentSldBlockRefFromFileRaw filePath px py scale))
         (LogMsg (strcat "\n[SLD-EQ] MISSING: Block file not found — '" filePath "'."))
       )
     )
    )
  )

  (setq finalX px)
  (setq finalY py)

  (if blockRef
    (progn
      (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
      ;; Only auto-shift to touch a GUESSED bbox edge when this node's own position wasn't
      ;; already exact — an exact declared-endpoint position is correct as inserted.
      (if (and bbox (not exactMath) parentEntry)
        (progn
          (setq shiftY (- py (nth 3 bbox)))
          (if (> (abs shiftY) 0.0001)
            (progn
              (vl-catch-all-apply 'vla-Move (list blockRef (Pt3 px (nth 3 bbox)) (Pt3 px py)))
              (setq finalY py)
            )
          )
          (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
        )
      )
      (LogMsg (strcat "\n[SLD-EQ] OK: '" effectiveName "' placed for " nodeId
                      (cond (exactMath " (exact declared endpoint).") (parentEntry " (touching parent's bbox).") (t "."))))
      (if (and propValue (/= propValue ""))
        (vl-catch-all-apply '(lambda () (SetDynamicBlockPropertyAuto (vlax-vla-object->ename blockRef) propValue)))
      )
      (if attrPairs (SetBlockAttributeTexts blockRef attrPairs))
    )
    (progn
      ;; No real block (none configured, or import failed) — draw the placeholder shape, sized
      ;; analytically (we drew it, no bbox query needed) so its top edge also lands at (px, py)
      ;; when following a parent via the bbox-touch fallback.
      (setq r (* 0.6 scale))
      (if (and parentEntry (not exactMath))
        (progn
          (DrawEquipmentSldSymbolByKind kind px (- py r) scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 2.0)) (+ px (* r 2.5)) py))
        )
        (progn
          (DrawEquipmentSldSymbolByKind kind px py scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 1.0)) (+ px (* r 2.5)) (+ py (* r 1.0))))
        )
      )
    )
  )

  ;; Store this node's real bbox + its own declared world-attachment point (if it has one) —
  ;; whichever a CHILD of this node will read back as "parentEntry" above.
  (setq declOutX (if hasOutput (+ finalX outputDx) nil))
  (setq declOutY (if hasOutput (+ finalY outputDy) nil))
  (if bbox (StoreSldNodeBBox nodeId (list (nth 0 bbox) (nth 1 bbox) (nth 2 bbox) (nth 3 bbox) declOutX declOutY)))

  (setq labelY (if bbox (- (nth 1 bbox) 0.3) (- py 1.0)))
  (if (and labelText (/= labelText "")) (InsertEquipmentSldLabel px labelY labelText))
  (princ)
)

;; Placeholder geometry (no block configured for that kind) — circles/rectangles/mtext letters,
;; the same shape set used elsewhere in this file for other schematic symbols.
(defun DrawEquipmentSldSymbolByKind (kind x y scale / acadObj doc space r pt pt2 c1 c2 pline ptArray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq r (* 0.15 scale))
  (vl-catch-all-apply
    '(lambda ()
       (cond
         ((or (= kind "transformer") (= kind "stepUpTransformer") (= kind "stepDownTransformer"))
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list (- x (* r 0.6)) y 0.0))
          (setq c1 (vla-addcircle space pt (* r 0.75)))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (+ x (* r 0.6)) y 0.0))
          (setq c2 (vla-addcircle space pt2 (* r 0.75)))
          (vla-put-layer c2 "E-SLD-SYMBOLS")
         )
         ((= kind "evCharger")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "EV"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "utilityMeter")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "M"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "ctCabinet")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.7)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "CT"))
          (vla-put-height mtextObj (* r 0.55))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "acDisconnect")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "D"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((or (= kind "panel") (= kind "subPanel"))
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x r) (- y r) (+ x r) (- y r) (+ x r) (+ y r) (- x r) (+ y r)))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
          (DrawEquipmentSldWire x (- y (* r 0.7)) x (+ y (* r 0.7)))
         )
         (t
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (+ y (* r 0.45)) (- x (* r 0.7)) (+ y (* r 0.45))))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
       )
     )
  )
  (princ)
)

(defun DrawEquipmentSldWire (x1 y1 x2 y2 / acadObj doc space pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline space pt1 pt2))
       (vla-put-layer lineObj "E-SLD-WIRES")
     )
  )
  (princ)
)

(defun InsertEquipmentSldLabel (x y text / acadObj doc space pt mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq mtextObj (vla-addmtext space pt 3.0 text))
       (vla-put-height mtextObj 0.15)
       (vla-put-layer mtextObj "E-SLD-SYMBOLS")
     )
  )
  (princ)
)

;; Creates ONE paper-space viewport on layoutName framing the model-space area centered at
;; (centerX, centerY) with the given model-space view height. Activates the viewport (MSpace) to
;; zoom/center it — there's no reliable ActiveX property pair for "model-space look-at point"
;; across BricsCAD versions, so this uses the command line for that one step, wrapped
;; defensively so a prompt-sequence mismatch can't halt the rest of the automation.
(defun CreateEquipmentSldViewport (layoutName centerX centerY viewHeight vpX vpY vpWidth vpHeight / acadObj doc lay pviewport oldCtab pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if (not lay)
    (LogMsg (strcat "\n[SLD-EQ] SKIPPED: Sheet '" layoutName "' not found — viewport not created."))
    (progn
      (setq oldCtab (getvar "CTAB"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
           (vlax-safearray-fill pt (list vpX vpY 0.0))
           (setq pviewport (vla-AddPViewport (vla-get-block lay) pt vpWidth vpHeight))
           (vla-put-layer pviewport "E-SLD-VIEWPORT")
           (vla-Display pviewport :vlax-true)
           (vla-put-MSpace doc :vlax-true)
           (vla-put-ActivePViewport lay pviewport)
           (command "_.zoom" "_center" (strcat (rtos centerX 2 4) "," (rtos centerY 2 4) ",0") (rtos viewHeight 2 4))
           (vla-put-MSpace doc :vlax-false)
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (if pviewport
        (LogMsg (strcat "\n[SLD-EQ] OK: Created viewport on " layoutName " framing the model-space SLD."))
        (LogMsg (strcat "\n[SLD-EQ] FAILED: Could not create viewport on " layoutName "."))
      )
    )
  )
  (princ)
)

(defun WriteVerificationReport (/ f reportPath)
  (setq reportPath (strcat (getvar "DWGPREFIX") "verification_report.txt"))
  (setq f (open reportPath "w"))
  (if f
    (progn
      (write-line "=== AUTOLISP GENERATION VERIFICATION REPORT ===" f)
      (write-line (strcat "Drawing: " (getvar "DWGNAME")) f)
      (write-line "" f)
      (if *RunLog*
        (foreach line (reverse *RunLog*)
          (write-line line f)
        )
        (write-line "(No warnings or notable events logged this run.)" f)
      )
      (close f)
      (princ (strcat "\n\nVerification report written to: " reportPath))
    )
    (princ (strcat "\nWarning: Could not write verification report to " reportPath))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetLayout
;; Description: Retrieves a layout object by name (case-insensitive).
;; Arguments:   name (STR) - Name of the layout.
;; Returns:     The layout object if found, nil otherwise.
;; ==========================================================================
(defun GetLayout (name / acadObj doc layouts found)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq found nil)
  (vlax-for lay layouts
    (if (= (strcase (vla-get-name lay)) (strcase name))
      (setq found lay)
    )
  )
  found
)

;; ==========================================================================
;; FUNCTION: LayoutExists
;; Description: Checks if a layout exists within the active document.
;; Arguments:   name (STR) - Name of the layout to verify (case-insensitive).
;; Returns:     T if the layout exists, nil otherwise.
;; ==========================================================================
(defun LayoutExists (name)
  (if (GetLayout name) t nil)
)

;; ==========================================================================
;; FUNCTION: DeleteExistingLayouts
;; Description: Deletes all Paper Space layouts in the active drawing, 
;;              excluding the "Model" tab.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay deleteResult layoutBlock entsToErase ent)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  (princ "\nPreparing drawing for clean rebuilding...")
  
  ;; Create a temporary layout to hold the paper space requirement
  (setq tempLay (vla-add layouts "CAD_Automation_Temp"))
  (vla-put-activelayout doc tempLay)
  
  ;; Collect all other paper space layout objects
  (setq layoutsToDelete '())
  (vlax-for lay layouts
    (setq name (vla-get-name lay))
    (if (and (/= (strcase name) "MODEL")
             (/= (strcase name) "CAD_AUTOMATION_TEMP"))
      (setq layoutsToDelete (cons lay layoutsToDelete))
    )
  )
  
  ;; Delete all other layouts — if a layout can't be deleted (e.g. it's the ACTIVE tab in
  ;; BricsCAD when MAIN runs, which some CAD builds refuse to delete despite tempLay being made
  ;; active above), fall back to erasing every entity inside it directly, so stale content from a
  ;; previous run (like an old MTEXT block at its old coordinate) never survives a regenerate —
  ;; only the layout TAB itself would remain, and CreateLayouts repopulates it fresh either way.
  (foreach lay layoutsToDelete
    (princ (strcat "\nDeleting layout: " (vla-get-name lay) "..."))
    (setq deleteResult (vl-catch-all-apply 'vla-delete (list lay)))
    (if (vl-catch-all-error-p deleteResult)
      (progn
        (LogMsg (strcat "\n[LAYOUT] WARNING: Could not delete layout '" (vla-get-name lay) "' (" (vl-catch-all-error-message deleteResult) ") — erasing its contents directly instead."))
        (vl-catch-all-apply
          '(lambda ()
             (setq layoutBlock (vla-get-block lay))
             (setq entsToErase '())
             (vlax-for ent layoutBlock (setq entsToErase (cons ent entsToErase)))
             (foreach ent entsToErase (vl-catch-all-apply 'vla-delete (list ent)))
           )
        )
      )
    )
  )
  (princ "\nCleanup of old layouts complete.")
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureLayout
;; Description: Configures the layout page setup (plotter, paper size, scale, etc.)
;;              by copying from Page Setup "T-1" if it exists, or manually 
;;              applying the properties from the screenshot configuration.
;; Arguments:   name (STR) - Name of the layout to configure.
;; Returns:     None
;; ==========================================================================
(defun ConfigureLayout (name / acadObj doc layouts lay plotConfigs setup origin)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout name))
  
  (princ (strcat "\nConfiguring page setup for layout: " name))
  
  ;; Try to copy from Page Setup "T-1" first
  (setq plotConfigs (vla-get-plotconfigurations doc))
  (setq setup nil)
  (vl-catch-all-apply
    '(lambda ()
       (setq setup (vla-item plotConfigs "T-1"))
     )
  )
  
  (if setup
    (progn
      (princ "\nCopying settings from Page Setup 'T-1'...")
      (vla-copyfrom lay setup)
    )
    (progn
      (princ "\nPage Setup 'T-1' not found. Applying settings manually...")
      
      ;; 1. Set Printer / Plotter configuration (try primary config, fallback to secondary)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "DWG To PDF.pc3")))
        (vl-catch-all-apply 'vla-put-configname (list lay "Print As PDF.pc3"))
      )

      ;; 2. Set Paper size
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "ARCH_full_bleed_D_(36.00_x_24.00_Inches)"))

      ;; 3. Set Paper units (0 = Inches, 1 = Millimeters)
      (vl-catch-all-apply 'vla-put-paperunits (list lay 0))

      ;; 4. Set Drawing orientation (0/1/2/3 = 0/90/180/270 degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay 0))

      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))

      ;; 6. Set Plot scale to custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay 1 1))

      ;; 7. Set Plot offset
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(0 0))
      (vl-catch-all-apply 'vla-put-plotorigin (list lay origin))

      ;; 8. Set Plot Options
      (vl-catch-all-apply 'vla-put-plotwithlineweights (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotwithplotstyles (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotpaperspacelast (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-stylesheet (list lay ""))
    )
  )
  (vl-catch-all-apply 'vla-refreshplotdevice (list lay))
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddTextToLayout
;; Description: Adds an MText object to the Paper Space of a specified layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              textString (STR) - Text content.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;;              height (REAL) - Text height.
;; Returns:     None
;; ==========================================================================
(defun AddTextToLayout (layoutName textString x y height width / acadObj doc layouts lay block pt txt targetHeight targetWidth clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  ;; Clamp X and Y coordinates to stay inside sheet border (0.625 to 31.500 for X, 0.625 to 23.000 for Y)
  (setq clampedX (max 0.625 (min 31.500 x)))
  (setq clampedY (max 0.625 (min 23.000 y)))

  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list clampedX clampedY 0.0))
  
  (if (and height (> height 0.0))
    (setq targetHeight height)
    (setq targetHeight 0.1875)
  )
  
  (if (and width (> width 0.0))
    (setq targetWidth width)
    (setq targetWidth 9.5)
  )
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt targetWidth textString))
       (vla-put-height txt targetHeight)
       ;; Top-Left attachment point so text flows cleanly down and right inside the border
       (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
       (vla-put-insertionpoint txt pt)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertNotesMTextAt
;; Description: Inserts structured notes MText block into layout with bold header and clean paragraph line breaks.
;; Arguments:   layoutName (STR) - Target layout name.
;;              headerText (STR) - "NOTE:" or "NOTES:".
;;              notesList (LIST) - List of string note points.
;;              x, y (REAL) - Top-left insertion coordinates.
;;              boxWidth (REAL) - Width of text column for wrapping.
;; Returns:     None
;; ==========================================================================
(defun InsertNotesMTextAt (layoutName headerText notesList x y boxWidth / acadObj doc lay block pt txt targetWidth textStr lineIdx clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq block (vla-get-block lay))
      (setq clampedX (max 0.625 (min 31.500 x)))
      (setq clampedY (max 0.625 (min 23.000 y)))
      (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
      (vlax-safearray-fill pt (list clampedX clampedY 0.0))
      
      ;; Bold + underlined Verdana header, same convention InsertOcpdCalculation/
      ;; InsertWireCalculation's own JS-built header line uses (\L starts underline, \l ends
      ;; it), so Notes reads as the same family of calc text on the sheet instead of a visibly
      ;; different font/size/style.
      (setq textStr (strcat "{\\fVerdana|b1|i0|c0|p34;\\L" headerText "\\l}"))
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "\\P" (itoa lineIdx) ". " noteItem))
        (setq lineIdx (1+ lineIdx))
      )

      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )

      (vl-catch-all-apply
        '(lambda ()
           ;; Same text style/height as InsertOcpdCalculation/InsertWireCalculation (Standard
           ;; style, 0.125" height) — Notes previously used neither, so it stood out at a
           ;; different size/font next to the OCPD/Wire Calc text on the same sheet.
           (EnsureTextStyleNotes)
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-stylename txt "Standard")
           (vla-put-height txt 0.125)
           (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
           (vla-put-insertionpoint txt pt)
         )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockExists
;; Description: Checks if a block definition exists in the active drawing.
;; Arguments:   name (STR) - Name of the block to verify.
;; Returns:     T if it exists, nil otherwise.
;; ==========================================================================
(defun BlockExists (name / acadObj doc blocks exists)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq blocks (vla-get-blocks doc))
  (setq exists nil)
  (vl-catch-all-apply
    '(lambda ()
       (if (vla-item blocks name)
         (setq exists t)
       )
     )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: EraseElementAtCoordinate
;; Description: Erases any block, text, or table entity located near (x, y) 
;;              in the specified layout when hidden from the web interface.
;; Arguments:   layoutName (STR) - Target layout name.
;;              x, y (REAL) - Coordinates in inches.
;; Returns:     None
;; ==========================================================================
(defun EraseElementAtCoordinate (layoutName x y / acadObj doc lay blockObj item pt px py)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq blockObj (vla-get-block lay))
      (vlax-for item blockObj
        (if (vlax-property-available-p item 'InsertionPoint)
          (progn
            (setq pt (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint item))))
            (setq px (car pt))
            (setq py (cadr pt))
            (if (and (< (abs (- px x)) 1.2) (< (abs (- py y)) 1.2))
              (vl-catch-all-apply 'vla-delete (list item))
            )
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawVerticalLineAt
;; Description: Draws a vertical divider line in Paper Space at x from y1 to y2.
;; ==========================================================================
(defun DrawVerticalLineAt (layoutName x y1 y2 / acadObj doc layouts lay block pt1 pt2)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x y2 0.0))
  (vl-catch-all-apply '(lambda () (vla-AddLine block pt1 pt2)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRightSideTitleBlockAt
;; Description: Inserts standard Right-Hand Title Block Table for plan details at (x, y).
;; ==========================================================================
(defun InsertRightSideTitleBlockAt (layoutName x y contentRows / acadObj doc lay block pt titleTable r val existingTable)
  ;; Self-heals a stale table left over from an older generator version (previously 9 rows total —
  ;; too short to hold all 8 content rows, so Company Info silently fell off the bottom). If a
  ;; table already sits at this coordinate with fewer than 10 rows, delete it so the insert below
  ;; recreates it at the current (correct) size instead of silently reusing the undersized one.
  (setq existingTable (GetTableAtCoordinate layoutName x y))
  (if (and existingTable (< (vla-get-rows existingTable) 10))
    (vl-catch-all-apply 'vla-delete (list existingTable))
  )
  (if (not (CustomTableAtCoordinateExists layoutName x y))
    (InsertCustomTableAt layoutName "{\fArial|b0;PROJECT & PLAN DETAILS}" x y 3.5000 23.2500 10 1 (list 3.5000) (list "SHEET TITLE & INFO") nil nil)
  )
  ;; Populate rows 2-9 with real sheet/project/revision/company info (contentRows — 8 items: Sheet,
  ;; Project, Address, Designed By, Reviewed By, Rev, Max Ambient Temp, Company Info), same table
  ;; every layout shares — computed per-sheet in lispGenerator.ts, not hardcoded here. Table has 10
  ;; rows total (1 title + 1 header + 8 data) so the last item (Company Info) actually lands in a
  ;; row instead of being dropped by the old 9-row table's bounds check.
  (if contentRows
    (progn
      (setq titleTable (GetTableAtCoordinate layoutName x y))
      (if titleTable
        (progn
          (setq r 2)
          (foreach val contentRows
            (if (< r 10) (vl-catch-all-apply 'vla-SetText (list titleTable r 0 val)))
            (setq r (1+ r))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: TitleBlockInserted
;; Description: Checks if a title block is already inserted in the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              blockName (STR) - Name of the block.
;; Returns:     T if it already exists in layout Paper Space, nil otherwise.
;; ==========================================================================
(defun TitleBlockInserted (layoutName blockName / acadObj doc layouts lay block inserted name)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq name (vl-catch-all-apply 'vla-get-effectivename (list ent)))
        (if (vl-catch-all-error-p name)
          (setq name (vla-get-name ent))
        )
        (if (= (strcase name) (strcase blockName))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: EnsureTextStyleNotes
;; Description: Ensures that the Notes text style exists in the active drawing
;;              with the font file "verdana.ttf", height 0.0, width factor 1.0, and oblique angle 0.0.
;; ==========================================================================
(defun EnsureTextStyleNotes (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "Notes")))
    (progn
      (setq textStyle (vla-add textStyles "Notes"))
      (vla-put-fontfile textStyle "verdana.ttf")
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; Bold counterpart of EnsureTextStyleNotes — same Verdana face, requested with the actual Bold
;; flag (SetFont's 2nd arg) so title/header table rows read bold without any per-cell MTEXT
;; format-code hacks (e.g. "{\b1;...}" baked into the string itself).
(defun EnsureTextStyleNotesBold (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "Notes-Bold")))
    (progn
      (setq textStyle (vla-add textStyles "Notes-Bold"))
      (vl-catch-all-apply 'vla-SetFont (list textStyle "Verdana" :vlax-true :vlax-false 0 34))
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; ==========================================================================
;; FUNCTION: FormatTableRows
;; Description: The one shared table-formatting call every Insert*Table function uses instead
;;              of hand-rolling its own style/height/alignment — Title and Header rows always
;;              get the bold style + Middle Center; Data rows get the regular style + whatever
;;              alignment the caller asks for (nil = Middle Center, matching the old default).
;; Arguments:   tableObj (OBJ), dataAlign (INT or nil) - AutoCAD cell alignment code for Data
;;              rows: 1-3 Top L/C/R, 4-6 Middle L/C/R, 7-9 Bottom L/C/R.
;; Returns:     None
;; ==========================================================================
(defun FormatTableRows (tableObj dataAlign / )
  (EnsureTextStyleNotes)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; Title
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; Header
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; Data
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.15))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.15))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.15))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 (if dataAlign dataAlign 5)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertTitleBlock
;; Description: Inserts the title block at (0, 0, 0) on the layout.
;; Arguments:   layoutName (STR) - Name of layout to insert title block on.
;; Returns:     None
;; ==========================================================================
(defun InsertTitleBlock (layoutName / acadObj doc layouts lay block pt name blockRef)
  (setq name "TITLE BLOCK_EV")
  (cond
    ((not (BlockExists name))
     (princ (strcat "\nWarning: Title block definition '" name "' not found in drawing."))
    )
    ((TitleBlockInserted layoutName name)
     (princ (strcat "\nTitle block '" name "' already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting title block '" name "' on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.0 0.0 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt name 1.0 1.0 1.0 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CatalogTableInserted
;; Description: Checks if a table with StyleName "Catalog Tables" at the Title Block coordinate
;;              already exists on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CatalogTableInserted (layoutName / acadObj doc layouts lay block inserted style insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 23.625 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertCatalogTable
;; Description: Inserts a catalog table at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj)
  (cond
    ((CatalogTableInserted layoutName)
     (princ (strcat "\nCatalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     ;; Ensure Notes text style is created
     (EnsureTextStyleNotes)
     
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 23.625 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Create table with 1 row, 1 column, row height 2.5, column width 31.75
          (setq tableObj (vla-AddTable block pt 1 1 2.5 31.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.15))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.15))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.15))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
          ;; Enable and configure table breaks
          (vl-catch-all-apply 'vla-put-EnableBreak (list tableObj :vlax-true))
          (vl-catch-all-apply 'vla-put-TableBreakHeight (list tableObj 2.75))
          (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list tableObj 1)) ; 1 = Right
          (vl-catch-all-apply 'vla-put-BreakSpacing (list tableObj 1.0))
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SheetCatalogTableInserted
;; Description: Checks if the Sheet Catalog table already exists at the correct coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun SheetCatalogTableInserted (layoutName / acadObj doc layouts lay block inserted insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 21.125 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertSheetCatalogTable
;; Description: Inserts a dynamic Sheet Catalog table on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertSheetCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj numRows i item layoutNameStr layoutTitleStr)
  (cond
    ((SheetCatalogTableInserted layoutName)
     (princ (strcat "\nSheet Catalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq numRows 12)
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\nInserting Sheet Catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 21.125 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Ensure Notes text style is created
          (EnsureTextStyleNotes)
          
          ;; Create table: numRows rows, 2 columns, row height/column width from labels.json
          (setq tableObj (vla-AddTable block pt numRows 2 0.35 4.25))
          
          ;; Set table style — Title/Header bold + Middle Center, Data regular + Middle Center
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          (FormatTableRows tableObj nil)

          ;; Set column widths
          (vla-SetColumnWidth tableObj 0 1.25)
          (vla-SetColumnWidth tableObj 1 4.25)
          
          ;; Set table headers
          (vla-SetText tableObj 0 0 "SHEET CATALOG")
          (vla-SetText tableObj 1 0 "SHEET#")
          (vla-SetText tableObj 1 1 "DESCRIPTION")
          
          ;; Populate layout data
          (setq i 0)
          (foreach item '(
         ("G-01" "COVER SHEET")
         ("G-02" "GENERAL NOTES")
         ("A-01" "SITE PLAN")
         ("E-01" "ENLARGED SITE PLAN")
         ("E-02" "MOUNTING DETAILS")
         ("E-03" "ELECTRICAL DIAGRAM AND CALCULATIONS")
         ("E-03.1" "LOAD CALCULATIONS")
         ("E-03.2" "LOAD CALCULATIONS")
         ("E-03.3" "VOLTAGE DROP")
         ("SS" "SPEC SHEETS")
          )
            (setq layoutNameStr (car item))
            (setq layoutTitleStr (cadr item))
            (vla-SetText tableObj (+ 2 i) 0 layoutNameStr)
            (vla-SetText tableObj (+ 2 i) 1 layoutTitleStr)
            (setq i (1+ i))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertWireCalculation
;; Description: Inserts a formatted MText block for wire calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertWireCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (princ (strcat "\nInserting wire calculation notes on layout: " layoutName))

  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)

  (vl-catch-all-apply
    '(lambda ()
       ;; Ensure Notes text style is created
       (EnsureTextStyleNotes)
         ;; Create MText object — width/style/height from src/config/mtextFormats.json
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Standard")
       (vla-put-height mtextObj 0.125)
       (vla-put-width mtextObj 9.5)
       (vla-put-attachmentpoint mtextObj 1) ; 1 = acAttachmentPointTopLeft
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertOcpdCalculation
;; Description: Inserts a formatted MText block for OCPD calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertOcpdCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (princ (strcat "
Inserting OCPD calculation notes on layout: " layoutName))

  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)

  (vl-catch-all-apply
    '(lambda ()
       (EnsureTextStyleNotes)
       (setq mtextObj (vla-addmtext block ptSafearray 11.5 text))
       (vla-put-stylename mtextObj "Standard")
       (vla-put-height mtextObj 0.125)
       (vla-put-width mtextObj 11.5)
       (vla-put-attachmentpoint mtextObj 7) ; 7 = acAttachmentPointBottomLeft — the given pt IS the block's bottom-left corner, not its top-left
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLineOnLayoutIfMissing
;; Description: Draws a straight AcDbLine on a layout from (x1,y1) to (x2,y2), skipping it if a
;;              line with matching endpoints already exists there — safe to call every
;;              regenerate/MAIN run without piling up duplicate divider lines.
;; Arguments:   layoutName (STR), x1/y1/x2/y2 (REAL) - endpoints, Z assumed 0.
;; Returns:     None
;; ==========================================================================
(defun DrawLineOnLayoutIfMissing (layoutName x1 y1 x2 y2 / acadObj doc lay block exists sp ep lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (and (not exists) (= (vla-get-objectname ent) "AcDbLine"))
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) y1 0.01)
                 (equal (car ep) x2 0.01) (equal (cadr ep) y2 0.01))
          (setq exists T)
        )
      )
    )
  )
  (if (not exists)
    (vl-catch-all-apply '(lambda () (setq lineObj (vla-addline block (Pt3 x1 y1) (Pt3 x2 y2)))))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawTrackedHorizontalLine
;; Description: Draws one horizontal divider line starting at x1, self-correcting when ITS OWN Y
;;              position drifts a little (e.g. a table above it grows/shrinks a row) — an existing
;;              horizontal line on this layout that starts at x1 (same left anchor) AND sits within
;;              2" of the new y is treated as the SAME divider (stale from the last height) and
;;              erased before the new one is drawn. The 2" bound matters: every Load Schedule
;;              table's own divider on a sheet shares this exact x1 (the common left margin), so
;;              without it this would erase every OTHER table's divider too, not just this one's
;;              stale copy — multiple tables cascaded on one sheet would only ever keep the last
;;              divider drawn. Real height drift (a wrapped row, etc.) is at most ~1"; two
;;              different tables' dividers are always ≥4" apart (cascade gap + a table's own
;;              height), so 2" safely separates "this divider moved a bit" from "that's a
;;              different table's divider entirely."
;;              drawIt (T/nil) — when nil, any stale line found near y is still erased (so a table
;;              that used to cascade something below it and no longer does doesn't leave an orphan
;;              line behind), but no new line is drawn.
;; Arguments:   layoutName (STR), x1 (REAL) - left anchor, y (REAL) - height, x2 (REAL) - right end,
;;              drawIt (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawTrackedHorizontalLine (layoutName x1 y x2 drawIt / acadObj doc lay block sp ep toErase)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq toErase nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbLine")
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) (cadr ep) 0.01)
                 (<= (abs (- (cadr sp) y)) 2.0))
          (setq toErase (cons ent toErase))
        )
      )
    )
  )
  (foreach ent toErase (vl-catch-all-apply 'vla-delete (list ent)))
  (if drawIt
    (vl-catch-all-apply '(lambda () (vla-addline block (Pt3 x1 y) (Pt3 x2 y))))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawSheetBorderRect
;; Description: Draws a sheet boundary rectangle on a layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1 (REAL) - Lower-left corner coordinates.
;;              x2, y2 (REAL) - Upper-right corner coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawSheetBorderRect (layoutName x1 y1 x2 y2 / acadObj doc layouts lay block pts ptArray pline)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nDrawing sheet border rectangle on layout: " layoutName))
  
  (setq pts (list x1 y1 x2 y1 x2 y2 x1 y2))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq pline (vla-addlightweightpolyline block ptArray))
       (vla-put-closed pline :vlax-true)
       (vla-put-layer pline "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLine
;; Description: Draws a line entity from (x1, y1, z1) to (x2, y2, z2).
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1, z1 (REAL) - Start point coordinates.
;;              x2, y2, z2 (REAL) - End point coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawLine (layoutName x1 y1 z1 x2 y2 z2 / acadObj doc layouts lay block pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 z1))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 z2))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline block pt1 pt2))
       (vla-put-layer lineObj "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetTableAtCoordinate
;; Description: Finds a table object at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     The table object if found, nil otherwise.
;; ==========================================================================
(defun GetTableAtCoordinate (layoutName x y / acadObj doc layouts lay block foundTable insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq foundTable nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq foundTable ent)
        )
      )
    )
  )
  foundTable
)

;; ==========================================================================
;; FUNCTION: GetTableHeightOrFallback
;; Description: Gets height of table at coordinate, or returns fallback value.
;; Arguments:   layoutName (STR) - Layout name.
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              fallback (REAL) - Fallback height value.
;; Returns:     Table height if found, fallback otherwise.
;; ==========================================================================
(defun GetTableHeightOrFallback (layoutName x y fallback / tableObj h)
  (setq tableObj (GetTableAtCoordinate layoutName x y))
  (if tableObj
    (progn
      (setq h (vl-catch-all-apply 'vla-get-height (list tableObj)))
      (if (vl-catch-all-error-p h)
        fallback
        h
      )
    )
    fallback
  )
)

;; ==========================================================================
;; FUNCTION: InsertMLeaderAt
;; Description: Inserts an MLeader on layout with specified text.
;; Arguments:   layoutName (STR) - Name of layout.
;;              startX, startY (REAL) - Arrowhead coordinates.
;;              endX, endY (REAL) - Text coordinate.
;;              textString (STR) - MLeader text.
;; Returns:     None
;; ==========================================================================
(defun InsertMLeaderAt (layoutName startX startY endX endY textString / acadObj doc layouts lay block pts ptArray mleaderObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\nInserting MLeader on layout: " layoutName))
  
  (setq pts (list startX startY 0.0 endX endY 0.0))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 5)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq mleaderObj (vla-AddMLeader block ptArray 0))
       (vla-put-TextString mleaderObj textString)
       (vla-put-TextHeight mleaderObj 0.15)
       (vla-put-TextStyleName mleaderObj "Notes")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRasterImage
;; Description: Attaches a raster image file (a reference map uploaded in the web
;;              app, saved to disk alongside this .lsp) into layoutName's paper
;;              space. There's no ActiveX method to CREATE a new raster image
;;              reference, so this is the one place this file uses the command
;;              line (-IMAGEATTACH) instead of vla-* calls — wrapped in
;;              vl-catch-all-apply and a CTAB restore so a prompt-sequence
;;              mismatch or missing file can't halt the rest of the automation.
;; Arguments:   layoutName (STR), imagePath (STR) - absolute path on disk,
;;              x, y (REAL) - insertion point, width (REAL) - target width;
;;              BricsCAD scales height to preserve the image's aspect ratio.
;; Returns:     None
;; ==========================================================================
(defun InsertRasterImage (layoutName imagePath x y width / oldCtab oldCmdEcho)
  (if (findfile imagePath)
    (progn
      (setq oldCtab (getvar "CTAB"))
      (setq oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (command "._-IMAGEATTACH" imagePath (strcat (rtos x 2 6) "," (rtos y 2 6)) (rtos width 2 6) "0")
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (vl-catch-all-apply '(lambda () (setvar "CMDECHO" oldCmdEcho)))
      (LogMsg (strcat "\n[IMAGE] Attached '" imagePath "' on " layoutName " — verify placement; -IMAGEATTACH's prompt sequence can vary by version."))
    )
    (LogMsg (strcat "\n[IMAGE] MISSING: File not found — " imagePath))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CustomTableAtCoordinateExists
;; Description: Checks if a table already exists at the given coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CustomTableAtCoordinateExists (layoutName x y / acadObj doc layouts lay block exists insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertCustomTableAt
;; Description: Inserts a custom CAD table at the specified coordinate.
;; Arguments:   layoutName (STR) - Layout name.
;;              title (STR) - Table title (Row 0).
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              width (REAL) - Total table width.
;;              height (REAL) - Total table height.
;;              numRows (INT) - Number of rows.
;;              numCols (INT) - Number of columns.
;;              colWidths (LIST) - List of column width reals.
;;              headers (LIST) - List of header strings (Row 1).
;;              rowsData (LIST) - List of row-lists of cell strings (Row 2+), or nil for none.
;;              colAligns (LIST of INT, or nil) - one AutoCAD cell-alignment code (1-9) per
;;              column, applied to the header row and every data row; nil keeps the existing
;;              Middle Center default for every column (from src/config/tableFormats.json).
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData colAligns / acadObj doc layouts lay block pt tableObj i r c rowData val)
  (EnsureTextStyleNotes)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Create table object
       (setq tableObj (vla-AddTable block pt numRows numCols (/ height (float numRows)) (/ width (float numCols))))
       
       ;; Set row heights: Row 0 is Title (0.4375), other rows adjust dynamically based on count
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (cond
         ((= numRows 2)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 (- height 0.4375)))
         )
         ((= numRows 3)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 0.35))
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 2 (- height 0.7875)))
         )
         ((> numRows 3)
          (setq r 1)
          (while (< r numRows)
            (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r 0.35))
            (setq r (1+ r))
          )
         )
       )
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))

       ;; Title/Header bold + Middle Center, Data regular + Middle Center — one shared formatter
       ;; instead of each table hand-rolling its own style/height/alignment calls.
       (FormatTableRows tableObj nil)

       ;; Set column widths if provided
       (if colWidths
         (progn
           (setq i 0)
           (foreach w colWidths
             (vla-SetColumnWidth tableObj i w)
             (setq i (1+ i))
           )
         )
       )
       
       ;; Set table title
       (vla-SetText tableObj 0 0 title)
       
       ;; Set table headers if provided
       (if headers
         (progn
           (setq i 0)
           (foreach h headers
             (vla-SetText tableObj 1 i h)
             (setq i (1+ i))
           )
         )
       )

       ;; Populate data rows (Row 2+) if provided — this is what makes the table show real
       ;; project data instead of just a title + empty headers.
       (if rowsData
         (progn
           (setq r 2)
           (foreach rowData rowsData
             (if (< r numRows)
               (progn
                 (setq c 0)
                 (foreach val rowData
                   (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
                   (setq c (1+ c))
                 )
                 (setq r (1+ r))
               )
             )
           )
         )
       )

       ;; Per-column justification override (tableFormats.json) — applied to the header row and
       ;; every populated data row, after FormatTableRows' whole-table default so it wins.
       (if colAligns
         (progn
           (setq r 1)
           (while (< r numRows)
             (setq c 0)
             (foreach a colAligns
               (if (< c numCols) (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c a)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLoadScheduleTable
;; Description: Mirrored double-column panel schedule (odd circuits left, even circuits right,
;;              Name/OCPD Rating/Poles merged across a multi-pole breaker's rows via
;;              vla-MergeCells) — the CAD-drawn equivalent of the web Load Schedule tab. Row 0 is
;;              the panel banner (title), row 1 is column headers, then dataRows, then
;;              summaryRows. mergeRanges are (topRow bottomRow leftCol rightCol) tuples, 0-indexed
;;              from this table's own top-left, applied after every cell is populated so the
;;              table still reads correctly even if a merge call fails on a given BricsCAD build.
;; UNVERIFIED: vla-MergeCells has not been run against a live BricsCAD session — confirm the
;;              merged cells (Name/OCPD Rating/Poles spans, and the two summary-row colspans)
;;              render correctly before relying on this for a real submittal set.
;; Arguments:   layoutName (STR), x/y (REAL) - insertion point.
;;              width/height (REAL) - total table size.
;;              numRows/numCols (INT) - total grid dimensions (title+header+data+summary).
;;              bannerText (STR) - row 0 title.
;;              columnHeaders (LIST of STR) - row 1.
;;              dataRows (LIST of LIST of STR) - rows 2..2+N-1.
;;              summaryRows (LIST of LIST of STR) - final 3 rows.
;;              mergeRanges (LIST of LIST of 4 INT) - cells to merge after population.
;; Returns:     None
;; ==========================================================================
(defun InsertLoadScheduleTable (layoutName x y width height numRows numCols bannerText columnHeaders dataRows summaryRows mergeRanges drawDivider / acadObj doc layouts lay block pt tableObj i r c rowData val allRows mr realHeight lineY)
  (EnsureTextStyleNotes)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))

  (vl-catch-all-apply
    '(lambda ()
       ;; Create table object
       (setq tableObj (vla-AddTable block pt numRows numCols (/ height (float numRows)) (/ width (float numCols))))

       ;; Row 0 = title (taller), every other row an even share of what's left
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (setq r 1)
       (while (< r numRows)
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (/ (- height 0.4375) (float (1- numRows)))))
         (setq r (1+ r))
       )

       ;; Table style — Title/Header bold + Middle Center, Data regular + Middle Center (shared
       ;; formatter, same convention as InsertCustomTableAt)
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (FormatTableRows tableObj nil)

       ;; Title (row 0)
       (vla-SetText tableObj 0 0 bannerText)

       ;; Header row (row 1)
       (setq c 0)
       (foreach h columnHeaders
         (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj 1 c h)))
         (setq c (1+ c))
       )

       ;; Data rows + summary rows, back-to-back starting at row 2
       (setq allRows (append dataRows summaryRows))
       (setq r 2)
       (foreach rowData allRows
         (if (< r numRows)
           (progn
             (setq c 0)
             (foreach val rowData
               (if (and (< c numCols) (/= val "")) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )

       ;; Merge every multi-pole breaker's Name/OCPD Rating/Poles span and the two summary-row
       ;; colspans — applied last so a failed merge still leaves readable (if unmerged) text.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-MergeCells (list tableObj (nth 0 mr) (nth 1 mr) (nth 2 mr) (nth 3 mr)))
       )

       ;; Re-apply row height to every merged row — vla-MergeCells silently grows a row (most
       ;; visibly the full-width NOTE row, merged 0..numCols-1 in one shot) past whatever
       ;; SetRowHeight assigned it above, seemingly to its own larger internal default. Redone
       ;; here, after merging, so the merge can't have the last word on how tall these rows end
       ;; up — same target height as every other row, no bigger.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj (nth 0 mr) (/ (- height 0.4375) (float (1- numRows)))))
       )

       ;; Divider line 1" below this table's REAL bottom edge — measured off the table object
       ;; itself (Table.Height) rather than trusting the same "numRows * row height" estimate
       ;; that built it, so a row BricsCAD auto-grows taller than its SetRowHeight call (e.g. a
       ;; long wrapped NOTE row) still leaves exactly a 1" gap instead of the line drifting off
       ;; wherever the estimate assumed the table would end. Only actually DRAWN when drawDivider
       ;; is T — the last Load Schedule table on a sheet, with nothing cascading below it, passes
       ;; nil so no stray line is left sitting in the empty space above the sheet border.
       (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
       (if (vl-catch-all-error-p realHeight) (setq realHeight height))
       (setq lineY (- y realHeight 1.0))
       (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
       ;; *CascadeY* (global, deliberately not localized above) — "the Y ready for whatever
       ;; cascades next", 1" below the line just drawn. Read by the Voltage Drop Title/Table
       ;; placement further down this same generated script (see their own comments) so they
       ;; chain off this table's REAL rendered position instead of a separate pre-computed
       ;; estimate that could drift from it.
       (setq *CascadeY* (- lineY 1.0))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLoadScheduleDividerAt
;; Description: (Re)draws the divider line 1" below an ALREADY-EXISTING Load Schedule table at
;;              (x,y), and advances *CascadeY* the same way InsertLoadScheduleTable's own
;;              trailing divider does. Needed because that divider is drawn INSIDE
;;              InsertLoadScheduleTable, which a plain MAIN re-run skips entirely once
;;              CustomTableAtCoordinateExists says the table is already there — without this,
;;              a sheet whose tables were inserted before the divider-line feature existed would
;;              never get the missing lines added on a later regen. drawDivider (T/nil) mirrors
;;              InsertLoadScheduleTable's own flag — nil erases a stale line near this Y without
;;              redrawing it, for the last table on a sheet with nothing cascading below it.
;; Arguments:   layoutName (STR), x/y (REAL) - the table's own insertion point, drawDivider (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawLoadScheduleDividerAt (layoutName x y drawDivider / acadObj doc lay block tableObj ent insPt realHeight lineY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq tableObj nil)
  (vlax-for ent block
    (if (and (not tableObj) (= (vla-get-objectname ent) "AcDbTable"))
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt)) (equal (car insPt) x 0.01) (equal (cadr insPt) y 0.01))
          (setq tableObj ent)
        )
      )
    )
  )
  (if tableObj
    (progn
      (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
      (if (vl-catch-all-error-p realHeight) (setq realHeight 0.0))
      (setq lineY (- y realHeight 1.0))
      (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
      (setq *CascadeY* (- lineY 1.0))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockAtCoordinateExists
;; Description: Checks if a block reference with style name already exists at a coordinate.
;; ==========================================================================
(defun BlockAtCoordinateExists (layoutName blockName x y / acadObj doc layouts lay block exists effName insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq effName (vl-catch-all-apply '(lambda () (vla-get-effectivename ent))))
        (if (vl-catch-all-error-p effName)
          (setq effName (vl-catch-all-apply '(lambda () (vla-get-name ent))))
        )
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (not (vl-catch-all-error-p effName))
                 (= (strcase effName) (strcase blockName))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01)
            )
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertBlockAt
;; Description: Inserts a block definition at coordinates with a scale factor.
;; ==========================================================================
(defun InsertBlockAt (layoutName blockName x y scale / acadObj doc layouts lay block pt blockRef)
  (cond
    ((not (BlockExists blockName))
     (princ (strcat "\nWarning: Block definition '" blockName "' not found in drawing."))
    )
    ((BlockAtCoordinateExists layoutName blockName x y)
     (princ (strcat "\nBlock '" blockName "' already exists at (" (rtos x) "," (rtos y) ") on layout: " layoutName ". Skipping."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt (list x y 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt blockName scale scale scale 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetBlockAttributeTexts
;; Description: Sets attribute text on a block reference from a list of (tag . value) pairs
;;              (from a kind's attributeMap in sldBlocks.json, resolved in lispGenerator.ts).
;;              Matches by TagString case-insensitively; a pair whose tag isn't found in the
;;              block is silently skipped (not every block has every mapped attribute).
;; ==========================================================================
(defun SetBlockAttributeTexts (blockRef attrPairs / attribs tag val found)
  (cond
    ((not (and blockRef (vlax-property-available-p blockRef 'HasAttributes) (= (vla-get-HasAttributes blockRef) :vlax-true)))
     (LogMsg "\n[SLD-ATTR] SKIPPED: block has no attributes (HasAttributes is false) — attributeMap entries were configured but this block instance has none.")
    )
    (t
     (setq attribs nil)
     (vl-catch-all-apply '(lambda () (setq attribs (vlax-safearray->list (vlax-variant-value (vla-getattributes blockRef))))))
     (foreach pair attrPairs
       (setq tag (strcase (car pair)))
       (setq val (cdr pair))
       (setq found nil)
       (foreach attRef attribs
         (if (and (not found) (= (strcase (vla-get-TagString attRef)) tag))
           (progn
             (vl-catch-all-apply '(lambda () (vla-put-TextString attRef val)))
             (setq found T)
             (LogMsg (strcat "\n[SLD-ATTR] OK: set '" tag "' = '" val "'."))
           )
         )
       )
       (if (not found)
         (LogMsg (strcat "\n[SLD-ATTR] MISSING: tag '" tag "' not found on this block — check the exact Tag name in the Block Editor (attributeMap key must match exactly, case-insensitive)."))
       )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetDynamicBlockPropertyAuto
;; Description: Sets a dynamic/parametric property on a VLA-Object entity.
;;              Tries vla-GetAllowedValues first, falling back to typical string properties.
;; ==========================================================================
(defun SetDynamicBlockPropertyAuto (ent propValue / vlaObj props prop allowed varVal allowedList matchFound pName)
  (if (and ent propValue (/= propValue ""))
    (progn
      (setq vlaObj (vlax-ename->vla-object ent))
      (setq props nil)
      (vl-catch-all-apply
        '(lambda ()
          (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties vlaObj))))
        )
      )
      (if props
        (foreach prop props
          (setq pName (vla-get-PropertyName prop))
          (setq allowed (vl-catch-all-apply 'vla-GetAllowedValues (list prop)))
          (setq allowedList nil)
          (if (and allowed (not (vl-catch-all-error-p allowed)))
            (foreach val (vlax-safearray->list (vlax-variant-value allowed))
              (setq allowedList (cons (strcase (vl-prin1-to-string (vlax-variant-value val))) allowedList))
            )
          )
          (if (or (member (strcase (strcat """ propValue """)) allowedList)
                  (member (strcase propValue) allowedList)
                  (wcardmatch (strcase pName) "*VISIBIL*")
                  (wcardmatch (strcase pName) "*VOLT*")
                  (wcardmatch (strcase pName) "*TYPE*")
              )
            (progn
              (vl-catch-all-apply 'vla-put-Value (list prop (vlax-make-variant propValue vlax-vbString)))
              (setq matchFound T)
            )
          )
        )
      )
      ;; Setting a dynamic property's Value via COM doesn't force the block's displayed
      ;; geometry to redraw — without this it can visually keep showing whatever state it
      ;; last had (e.g. always looks like the default/last option), even though the value
      ;; underneath was actually set correctly.
      (if matchFound
        (progn
          (vl-catch-all-apply 'vla-Update (list vlaObj))
          (vl-catch-all-apply 'vla-Regen (list (vla-get-ActiveDocument (vlax-get-acad-object)) 1))
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; COMMAND: C:DUMPPROPS
;; Description: Dumps all dynamic/parametric block properties of entities in Model Space to block_props.txt.
;; ==========================================================================
(defun C:DUMPPROPS (/ f doc ms ent bName effName props prop pName allowed allowedValList val)
  ;; Writes next to the current drawing file — no machine-specific path, works for any user
  (setq f (open (strcat (getvar "DWGPREFIX") "block_props.txt") "w"))
  (if f
    (progn
      (write-line "=== DYNAMIC BLOCK PROPERTIES DUMP ===" f)
      (setq doc (vla-get-activedocument (vlax-get-acad-object)))
      (setq ms (vla-get-modelspace doc))
      (vlax-for ent ms
        (if (= (vla-get-ObjectName ent) "AcDbBlockReference")
          (progn
            (setq bName (vla-get-Name ent))
            (setq effName (vl-catch-all-apply 'vla-get-effectivename (list ent)))
            (if (vl-catch-all-error-p effName) (setq effName bName))
            (write-line (strcat "Block Insert: " bName " (Effective: " effName ")") f)
            (setq props nil)
            (vl-catch-all-apply
              '(lambda ()
                (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties ent))))
              )
            )
            (if props
              (foreach prop props
                (setq pName (vla-get-PropertyName prop))
                (setq allowedValList nil)
                (vl-catch-all-apply
                  '(lambda ()
                    (setq allowed (vla-GetAllowedValues prop))
                    (if (and allowed (not (vl-catch-all-error-p allowed)))
                      (foreach val (vlax-safearray->list (vlax-variant-value allowed))
                        (setq allowedValList (cons (vlax-variant-value val) allowedValList))
                      )
                    )
                  )
                )
                (write-line (strcat "  Property: '" pName "' | Value: " (vl-prin1-to-string (vlax-variant-value (vla-get-Value prop))) " | Allowed: " (vl-prin1-to-string allowedValList)) f)
              )
              (write-line "  No dynamic properties." f)
            )
          )
        )
      )
      (close f)
      (princ "
block_props.txt successfully written using ActiveX!")
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLayoutBlocks
;; Description: Inserts layout-specific template blocks dynamically.
;; ==========================================================================
(defun InsertLayoutBlocks (layoutName / name y1 y2 y3 y4 h1 h2 h3 y_map h_map y_notes h_notes tbRef scopeTable infoTable labels r c gt label)
  (setq name (strcase layoutName))
  ;; Universal Sheet Border & Right Title Block Divider Line on ALL Sheets
  (DrawSheetBorderRect layoutName 0.3750 0.3750 35.6250 23.6250)
  (DrawVerticalLineAt layoutName 32.1250 0.3750 23.6250)
  (EraseElementAtCoordinate layoutName 0.3750 23.6250)

  (cond
    ((= name "G-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: G-01 - COVER SHEET" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (setq tbRef (InsertBlockAt layoutName "TITLE BLOCK" 5.8750 23.6250 1.0000))
     (if tbRef
       (vl-catch-all-apply 'vla-put-XScaleFactor (list tbRef 0.8264))
     )
     (InsertSheetCatalogTable layoutName)
     (EraseElementAtCoordinate layoutName 0.3750 0.3750)
     (setq y_map 21.1250)
     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_map))
       (InsertCustomTableAt layoutName "{\\fArial|b0;LOCATION MAP}" 5.8750 y_map 19.1875 11.0000 2 1 (list 19.1875) nil nil nil)
     )
     (setq h_map (GetTableHeightOrFallback layoutName 5.8750 y_map 11.0000))
     
     (setq y_notes (- y_map h_map))
     (setq h_notes (- y_notes 0.3750))
     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_notes))
       (InsertCustomTableAt layoutName "{\\fArial|b0;GENERAL NOTES}" 5.8750 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil nil nil)
     )
     (if (not (CustomTableAtCoordinateExists layoutName 15.46875 y_notes))
       (InsertCustomTableAt layoutName "{\\fArial|b0;ENGINEERING SCOPE OF WORK}" 15.46875 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil nil nil)
     )
     (setq y1 21.1250)
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y1))
       (InsertCustomTableAt layoutName "{\\fArial|b0;LOCATION INFORMATION}" 25.0625 y1 7.0625 4.5 12 3 (list 2.96875 0.3000 3.79375) nil nil nil)
     )
     (setq h1 (GetTableHeightOrFallback layoutName 25.0625 y1 4.5))
     
     ;; Format LOCATION INFORMATION table (2 columns: Label, Details) with hidden inside gridlines
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y1))
     (if infoTable
       (progn
         ;; Set row 1 type to Data row
         (vl-catch-all-apply 'vla-SetRowType (list infoTable 1 4))
         
         (vla-SetText infoTable 1 0 "SITE COORDINATES")
         (vla-SetText infoTable 1 1 ":")
         (vla-SetText infoTable 1 2 "")
         (vla-SetText infoTable 2 0 "ADDRESS")
         (vla-SetText infoTable 2 1 ":")
         (vla-SetText infoTable 2 2 "")
         (vla-SetText infoTable 3 0 "CITY")
         (vla-SetText infoTable 3 1 ":")
         (vla-SetText infoTable 3 2 "")
         (vla-SetText infoTable 4 0 "STATE")
         (vla-SetText infoTable 4 1 ":")
         (vla-SetText infoTable 4 2 "")
         (vla-SetText infoTable 5 0 "ZIP")
         (vla-SetText infoTable 5 1 ":")
         (vla-SetText infoTable 5 2 "")
         (vla-SetText infoTable 6 0 "COUNTY")
         (vla-SetText infoTable 6 1 ":")
         (vla-SetText infoTable 6 2 "")
         (vla-SetText infoTable 7 0 "PERMITTING AUTHORITY")
         (vla-SetText infoTable 7 1 ":")
         (vla-SetText infoTable 7 2 "")
         (vla-SetText infoTable 8 0 "UTILITY")
         (vla-SetText infoTable 8 1 ":")
         (vla-SetText infoTable 8 2 "")
         (vla-SetText infoTable 9 0 "EV CHARGER NAME")
         (vla-SetText infoTable 9 1 ":")
         (vla-SetText infoTable 9 2 "DUAL-PORT EVSE-240V")
         (vla-SetText infoTable 10 0 "EV CHARGER MODEL")
         (vla-SetText infoTable 10 1 ":")
         (vla-SetText infoTable 10 2 "CPF50-L18")
         (vla-SetText infoTable 11 0 "MANUFACTURER")
         (vla-SetText infoTable 11 1 ":")
         (vla-SetText infoTable 11 2 "CHARGEPOINT")
         
         ;; Format cells and hide ALL gridlines on every cell first (every AcGridLineType:
         ;; 0=top,1=horizontal-inserted,2=bottom,3=left,4=vertical-inserted,5=right) — brute-force
         ;; over selectively hiding just the "inserted" types, since only hiding specific types
         ;; left the inside gridlines still visible. Then restore visibility on ONLY the table's
         ;; true outer perimeter (row 1 top, row 11 bottom, col 0 left, col 2 right), so every
         ;; internal divider between rows/columns stays hidden while the outer border remains.
         (setq r 1)
         (while (<= r 11)
           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))
           (setq c 0)
           (while (<= c 2)
             (setq gt 0)
             (while (<= gt 5)
               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r c gt :vlax-false))
               (setq gt (1+ gt))
             )
             (setq c (1+ c))
           )
           (setq r (1+ r))
         )
         (setq c 0)
         (while (<= c 2)
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 1 c 0 :vlax-true))
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 11 c 2 :vlax-true))
           (setq c (1+ c))
         )
         (setq r 1)
         (while (<= r 11)
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 3 :vlax-true))
           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 2 5 :vlax-true))
           (setq r (1+ r))
         )
         (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))
         (vl-catch-all-apply 'vla-Update (list infoTable))
       )
     )
     
     (setq y2 (- y1 h1))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y2))
       (InsertCustomTableAt layoutName "{\\fArial|b0;APPLICABLE CODES AND COMPLIANCE}" 25.0625 y2 7.0625 5.3750 2 1 (list 7.0625) nil nil nil)
     )
     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y2))
     (if infoTable (vl-catch-all-apply 'vla-SetText (list infoTable 1 0 "NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE\\P2023 NATIONAL ELECTRICAL CODE (NEC)\\P2021 INTERNATIONAL BUILDING CODE (IBC)\\P2021 INTERNATIONAL FIRE CODE (IFC)\\PADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS")))
     (setq h2 (GetTableHeightOrFallback layoutName 25.0625 y2 5.3750))
     
     (setq y3 (- y2 h2))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y3))
       (InsertCustomTableAt layoutName "{\\fArial|b0;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 5.6250 2 2 (list 2.96875 4.09375) (list "{\\fArial|b0;PROJECT SCOPE}" "{\\fArial|b0;DETAILS}") nil nil)
     )
     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))
     
     ;; Populate PROJECT SCOPE OF WORK table dynamic rows
     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))
     (if scopeTable
       (progn
         ;; Enable table breaks for PROJECT SCOPE OF WORK table
         (vl-catch-all-apply 'vla-put-EnableBreak (list scopeTable :vlax-true))
         (vl-catch-all-apply 'vla-put-TableBreakHeight (list scopeTable 10.0625))
         (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list scopeTable 2)) ; 2 = Left
         (vl-catch-all-apply 'vla-put-BreakSpacing (list scopeTable 1.0))
         (vl-catch-all-apply 'vla-put-RepeatTopLabels (list scopeTable :vlax-false))
         (vl-catch-all-apply 'vla-put-RepeatBottomLabels (list scopeTable :vlax-false))
         (vl-catch-all-apply 'vla-RecomputeTableBlock (list scopeTable :vlax-true))
         (vl-catch-all-apply 'vla-RecomputeTable (list scopeTable))
         (vl-catch-all-apply 'vla-Update (list scopeTable))
       )
     )
     
     (setq y4 (- y3 h3))
     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y4))
       (InsertCustomTableAt layoutName "{\\fArial|b0;VICINITY MAP}" 25.0625 y4 7.0625 (- y4 0.3750) 2 1 (list 7.0625) nil nil nil)
     )
     ;; -----------------------------------------------------------------------------------
     ;; MLeader: EVCS Location label in Vicinity Map detail area
     (InsertMLeaderAt layoutName 28.5625 3.3125 29.2000 3.9000 "PROPOSED EVCS LOCATION")
    )
    ((= name "G-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: G-02 - GENERAL NOTES" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (EraseElementAtCoordinate layoutName 21.6250 23.0000)
    )
    ((= name "A-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: A-01 - SITE PLAN" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
    )
    ((= name "E-01")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-01 - ENLARGED SITE PLAN" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
    )
    ((= name "E-02")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-02 - MOUNTING DETAILS" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
    )
    ((= name "E-03")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03 - ELECTRICAL DIAGRAM AND CALCULATIONS" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL DIAGRAM AND CALCULATIONS\\l}" 0.6250 23.1875 0.25 9.5)
     (InsertNotesMTextAt layoutName "NOTES:" (list "SCOPE OF WORK SHALL COMPLY WITH THE 2023 NEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM." "ALL CONDUCTORS SHALL BE COPPER, THHN/THWN-2 INSULATION, UNLESS OTHERWISE NOTED." "ALL OVERCURRENT PROTECTIVE DEVICES SHALL BE SIZED PER 2023 NEC 240.6(A) UNLESS OTHERWISE NOTED." "CONTRACTOR SHALL VERIFY ALL FIELD CONDITIONS, DIMENSIONS, AND AVAILABLE UTILITY CAPACITY PRIOR TO ROUGH-IN." "ALL WIRE SIZING, OCPD, AND VOLTAGE DROP CALCULATIONS ON THIS SHEET ARE BASED ON THE CONNECTED LOADS SHOWN AND SHALL BE FIELD-VERIFIED PRIOR TO INSTALLATION.") 0.6250 22.5000 9.5)
     (InsertWireCalculation layoutName (list 0.6250 7.5000 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1):\\l}" "\n"
      "CONDUCTORS AND CONDUIT TO BE INSTALLED BY UTILITY AND SHALL BE INSTALLED PER UTILITY STANDARDS AND REQUIREMENTS" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 2) (Cu):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 2\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 400A/2 = 200A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.96 X 1.00 X 225A = 216A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - {\\fVerdana|b1|i0|c0|p34;3/0 AWG}, 75%%dC RATED = 200A" "\n"
      "200A > 200A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 216A > 200A, AND {\\fVerdana|b1|i0|c0|p34;3/0 AWG} IS SUFFICIENT" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 3) (Cu):\\l}" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 2\\l}" "\n"
      "MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 400A/2 = 200A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.96 X 1.00 X 225A = 216A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - {\\fVerdana|b1|i0|c0|p34;3/0 AWG}, 75%%dC RATED = 200A" "\n"
      "200A > 200A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 216A > 200A, AND {\\fVerdana|b1|i0|c0|p34;3/0 AWG} IS SUFFICIENT" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 4) (Cu):\\l}" "\n"
      "MAX AC OUTPUT CURRENT = 40A" "\n"
      "ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)" "\n"
      "[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.96 X 1.00 X 55A = 52.8A" "\n"
      "TERMINAL RATING, [PER CEC 110.14(C)] - {\\fVerdana|b1|i0|c0|p34;8 AWG}, 75%%dC RATED = 50A" "\n"
      "50A > 40A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING" "\n"
      "ALSO, 52.8A > 40A, AND {\\fVerdana|b1|i0|c0|p34;8 AWG} IS SUFFICIENT"))
     (if (not (CustomTableAtCoordinateExists layoutName 10.6250 7.0000))
       (InsertCustomTableAt layoutName "{\\fArial|b0;CONDUIT SCHEDULE}" 10.6250 7.0000 19.0625 2.1875 6 6 (list 1.7000 2.5000 3.0638 3.7446 3.7446 4.3095) (list "TAG ID" "PARALLEL RUNS" "CONDUIT SIZE" "CONDUCTOR" "NEUTRAL" "GROUND") (list (list "1" "3" "2-1/2\" PVC" "CONDUCTORS AND CONDUIT TO BE INSTALLED BY UTILITY AND SHALL BE INSTALLED PER UTILITY STANDARDS AND REQUIREMENTS" "-" "-") (list "2" "2" "2\" PVC" "(3) 3/0 AWG THHN/THWN-2 (Cu)" "NONE" "(1) 3 AWG THHN/THWN-2 (Cu)") (list "3" "2" "2\" PVC" "(3) 3/0 AWG THHN/THWN-2 (Cu)" "NONE" "(1) 3 AWG THHN/THWN-2 (Cu)") (list "4" "1" "1/2\" PVC" "(2) 8 AWG THHN/THWN-2 (Cu)" "NONE" "(1) 10 AWG THHN/THWN-2 (Cu)")) nil)
     )
     (InsertOcpdCalculation layoutName (list 0.6250 8.2500 0.0) (strcat "{\\fVerdana|b1|i0|c0|p34;\\LOCPD FOR EV CHARGER:\\l}" "\n"
      "=(CHARGER RATED CURRENT (A)) X 1.25 [PER 625.41]" "\n"
      "=(32) X 1.25 = 40.00A = 40A OCPD" "\n"
      "" "\n"
      "{\\fVerdana|b1|i0|c0|p34;\\LOCPD FOR EVA, EVB, EVC, EVD DISTRIBUTION PANEL:\\l}" "\n"
      "=(CHARGER RATED CURRENT (A) X NO. OF CHARGERS) X 1.25 [PER 625.41]" "\n"
      "=(32 X 6) X 1.25 = 240.00A = 400A OCPD LOAD CALCULATIONS"))
     (DrawLineOnLayoutIfMissing layoutName 0.3750 7.9375 32.0625 7.9375)
     (DrawLineOnLayoutIfMissing layoutName 10.0000 7.9375 10.0000 0.3125)
    )
    ((= name "E-03.1")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03.1 - LOAD CALCULATIONS" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LLOAD CALCULATIONS\\l}" 1.3750 22.8750 0.25 9.5)
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 21.5000))
       (InsertLoadScheduleTable layoutName 1.3750 21.5000 29.6875 5.5375 18 13 "(N) 400A EVA - 208Y/120V - 3PH - 4W" (list "CIRCUIT" "NAME" "OCPD RATING" "POLES" "CONNECTED LOAD" "A" "B" "C" "CONNECTED LOAD" "POLES" "OCPD RATING" "NAME" "CIRCUIT") (list (list "1" "EV-CHARGER 01" "40A" "2" "3,328" "3,328" "" "" "-" "-" "-" "-" "-") (list "3" "EV-CHARGER 01" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 02" "4") (list "5" "EV-CHARGER 03" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 02" "6") (list "7" "EV-CHARGER 03" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 04" "8") (list "9" "EV-CHARGER 05" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 04" "10") (list "11" "EV-CHARGER 05" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 06" "12") (list "13" "EV-CHARGER 07" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 06" "14") (list "15" "EV-CHARGER 07" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 08" "16") (list "17" "EV-CHARGER 09" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 08" "18") (list "19" "EV-CHARGER 09" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 10" "20") (list "21" "EV-CHARGER 11" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 10" "22") (list "23" "EV-CHARGER 11" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 12" "24") (list "-" "-" "-" "-" "-" "3,328" "" "" "3,328" "2" "40A" "EV-CHARGER 12" "26")) (list (list "CONNECTED LOAD (VA)" "" "" "" "" "26,624" "26,624" "26,624" "TOTAL DEMAND (VA): 99,840" "" "" "" "") (list "DEMAND LOAD (VA)" "" "" "" "" "33,280" "33,280" "33,280" "TOTAL DEMAND (A): 277.14" "" "" "" "") (list "LINE CURRENT (A)" "" "" "" "" "277.33" "277.33" "277.33" "MAX LINE CURRENT (A): 277.33" "" "" "" "")) (list (list 2 3 1 1) (list 2 3 2 2) (list 2 3 3 3) (list 3 4 11 11) (list 3 4 10 10) (list 3 4 9 9) (list 4 5 1 1) (list 4 5 2 2) (list 4 5 3 3) (list 5 6 11 11) (list 5 6 10 10) (list 5 6 9 9) (list 6 7 1 1) (list 6 7 2 2) (list 6 7 3 3) (list 7 8 11 11) (list 7 8 10 10) (list 7 8 9 9) (list 8 9 1 1) (list 8 9 2 2) (list 8 9 3 3) (list 9 10 11 11) (list 9 10 10 10) (list 9 10 9 9) (list 10 11 1 1) (list 10 11 2 2) (list 10 11 3 3) (list 11 12 11 11) (list 11 12 10 10) (list 11 12 9 9) (list 12 13 1 1) (list 12 13 2 2) (list 12 13 3 3) (list 13 14 11 11) (list 13 14 10 10) (list 13 14 9 9) (list 15 15 0 4) (list 15 15 8 12) (list 16 16 0 4) (list 16 16 8 12) (list 17 17 0 4) (list 17 17 8 12)) T)
       (DrawLoadScheduleDividerAt layoutName 1.3750 21.5000 T)
     )
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;LOAD CALCULATION-02}" 1.3750 13.9625 0.25 9.5)
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 12.9625))
       (InsertLoadScheduleTable layoutName 1.3750 12.9625 29.6875 5.5375 18 13 "(N) 400A EVB - 208Y/120V - 3PH - 4W" (list "CIRCUIT" "NAME" "OCPD RATING" "POLES" "CONNECTED LOAD" "A" "B" "C" "CONNECTED LOAD" "POLES" "OCPD RATING" "NAME" "CIRCUIT") (list (list "1" "EV-CHARGER 13" "40A" "2" "3,328" "3,328" "" "" "-" "-" "-" "-" "-") (list "3" "EV-CHARGER 13" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 14" "4") (list "5" "EV-CHARGER 15" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 14" "6") (list "7" "EV-CHARGER 15" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 16" "8") (list "9" "EV-CHARGER 17" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 16" "10") (list "11" "EV-CHARGER 17" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 18" "12") (list "13" "EV-CHARGER 19" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 18" "14") (list "15" "EV-CHARGER 19" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 20" "16") (list "17" "EV-CHARGER 21" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 20" "18") (list "19" "EV-CHARGER 21" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 22" "20") (list "21" "EV-CHARGER 23" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 22" "22") (list "23" "EV-CHARGER 23" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 24" "24") (list "-" "-" "-" "-" "-" "3,328" "" "" "3,328" "2" "40A" "EV-CHARGER 24" "26")) (list (list "CONNECTED LOAD (VA)" "" "" "" "" "26,624" "26,624" "26,624" "TOTAL DEMAND (VA): 99,840" "" "" "" "") (list "DEMAND LOAD (VA)" "" "" "" "" "33,280" "33,280" "33,280" "TOTAL DEMAND (A): 277.14" "" "" "" "") (list "LINE CURRENT (A)" "" "" "" "" "277.33" "277.33" "277.33" "MAX LINE CURRENT (A): 277.33" "" "" "" "")) (list (list 2 3 1 1) (list 2 3 2 2) (list 2 3 3 3) (list 3 4 11 11) (list 3 4 10 10) (list 3 4 9 9) (list 4 5 1 1) (list 4 5 2 2) (list 4 5 3 3) (list 5 6 11 11) (list 5 6 10 10) (list 5 6 9 9) (list 6 7 1 1) (list 6 7 2 2) (list 6 7 3 3) (list 7 8 11 11) (list 7 8 10 10) (list 7 8 9 9) (list 8 9 1 1) (list 8 9 2 2) (list 8 9 3 3) (list 9 10 11 11) (list 9 10 10 10) (list 9 10 9 9) (list 10 11 1 1) (list 10 11 2 2) (list 10 11 3 3) (list 11 12 11 11) (list 11 12 10 10) (list 11 12 9 9) (list 12 13 1 1) (list 12 13 2 2) (list 12 13 3 3) (list 13 14 11 11) (list 13 14 10 10) (list 13 14 9 9) (list 15 15 0 4) (list 15 15 8 12) (list 16 16 0 4) (list 16 16 8 12) (list 17 17 0 4) (list 17 17 8 12)) nil)
       (DrawLoadScheduleDividerAt layoutName 1.3750 12.9625 nil)
     )
    )
    ((= name "E-03.2")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03.2 - LOAD CALCULATIONS" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LLOAD CALCULATION-03\\l}" 1.3750 22.8750 0.25 9.5)
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 21.5000))
       (InsertLoadScheduleTable layoutName 1.3750 21.5000 29.6875 5.5375 18 13 "(N) 400A EVC - 208Y/120V - 3PH - 4W" (list "CIRCUIT" "NAME" "OCPD RATING" "POLES" "CONNECTED LOAD" "A" "B" "C" "CONNECTED LOAD" "POLES" "OCPD RATING" "NAME" "CIRCUIT") (list (list "1" "EV-CHARGER 25" "40A" "2" "3,328" "3,328" "" "" "-" "-" "-" "-" "-") (list "3" "EV-CHARGER 25" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 26" "4") (list "5" "EV-CHARGER 27" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 26" "6") (list "7" "EV-CHARGER 27" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 28" "8") (list "9" "EV-CHARGER 29" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 28" "10") (list "11" "EV-CHARGER 29" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 30" "12") (list "13" "EV-CHARGER 31" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 30" "14") (list "15" "EV-CHARGER 31" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 32" "16") (list "17" "EV-CHARGER 33" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 32" "18") (list "19" "EV-CHARGER 33" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 34" "20") (list "21" "EV-CHARGER 35" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 34" "22") (list "23" "EV-CHARGER 35" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 36" "24") (list "-" "-" "-" "-" "-" "3,328" "" "" "3,328" "2" "40A" "EV-CHARGER 36" "26")) (list (list "CONNECTED LOAD (VA)" "" "" "" "" "26,624" "26,624" "26,624" "TOTAL DEMAND (VA): 99,840" "" "" "" "") (list "DEMAND LOAD (VA)" "" "" "" "" "33,280" "33,280" "33,280" "TOTAL DEMAND (A): 277.14" "" "" "" "") (list "LINE CURRENT (A)" "" "" "" "" "277.33" "277.33" "277.33" "MAX LINE CURRENT (A): 277.33" "" "" "" "")) (list (list 2 3 1 1) (list 2 3 2 2) (list 2 3 3 3) (list 3 4 11 11) (list 3 4 10 10) (list 3 4 9 9) (list 4 5 1 1) (list 4 5 2 2) (list 4 5 3 3) (list 5 6 11 11) (list 5 6 10 10) (list 5 6 9 9) (list 6 7 1 1) (list 6 7 2 2) (list 6 7 3 3) (list 7 8 11 11) (list 7 8 10 10) (list 7 8 9 9) (list 8 9 1 1) (list 8 9 2 2) (list 8 9 3 3) (list 9 10 11 11) (list 9 10 10 10) (list 9 10 9 9) (list 10 11 1 1) (list 10 11 2 2) (list 10 11 3 3) (list 11 12 11 11) (list 11 12 10 10) (list 11 12 9 9) (list 12 13 1 1) (list 12 13 2 2) (list 12 13 3 3) (list 13 14 11 11) (list 13 14 10 10) (list 13 14 9 9) (list 15 15 0 4) (list 15 15 8 12) (list 16 16 0 4) (list 16 16 8 12) (list 17 17 0 4) (list 17 17 8 12)) T)
       (DrawLoadScheduleDividerAt layoutName 1.3750 21.5000 T)
     )
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;LOAD CALCULATION-04}" 1.3750 13.9625 0.25 9.5)
     (if (not (CustomTableAtCoordinateExists layoutName 1.3750 12.9625))
       (InsertLoadScheduleTable layoutName 1.3750 12.9625 29.6875 5.5375 18 13 "(N) 400A EVD - 208Y/120V - 3PH - 4W" (list "CIRCUIT" "NAME" "OCPD RATING" "POLES" "CONNECTED LOAD" "A" "B" "C" "CONNECTED LOAD" "POLES" "OCPD RATING" "NAME" "CIRCUIT") (list (list "1" "EV-CHARGER 37" "40A" "2" "3,328" "3,328" "" "" "-" "-" "-" "-" "-") (list "3" "EV-CHARGER 37" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 38" "4") (list "5" "EV-CHARGER 39" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 38" "6") (list "7" "EV-CHARGER 39" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 40" "8") (list "9" "EV-CHARGER 41" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 40" "10") (list "11" "EV-CHARGER 41" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 42" "12") (list "13" "EV-CHARGER 43" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 42" "14") (list "15" "EV-CHARGER 43" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 44" "16") (list "17" "EV-CHARGER 45" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 44" "18") (list "19" "EV-CHARGER 45" "40A" "2" "3,328" "6,656" "" "" "3,328" "2" "40A" "EV-CHARGER 46" "20") (list "21" "EV-CHARGER 47" "40A" "2" "3,328" "" "6,656" "" "3,328" "2" "40A" "EV-CHARGER 46" "22") (list "23" "EV-CHARGER 47" "40A" "2" "3,328" "" "" "6,656" "3,328" "2" "40A" "EV-CHARGER 48" "24") (list "-" "-" "-" "-" "-" "3,328" "" "" "3,328" "2" "40A" "EV-CHARGER 48" "26")) (list (list "CONNECTED LOAD (VA)" "" "" "" "" "26,624" "26,624" "26,624" "TOTAL DEMAND (VA): 99,840" "" "" "" "") (list "DEMAND LOAD (VA)" "" "" "" "" "33,280" "33,280" "33,280" "TOTAL DEMAND (A): 277.14" "" "" "" "") (list "LINE CURRENT (A)" "" "" "" "" "277.33" "277.33" "277.33" "MAX LINE CURRENT (A): 277.33" "" "" "" "")) (list (list 2 3 1 1) (list 2 3 2 2) (list 2 3 3 3) (list 3 4 11 11) (list 3 4 10 10) (list 3 4 9 9) (list 4 5 1 1) (list 4 5 2 2) (list 4 5 3 3) (list 5 6 11 11) (list 5 6 10 10) (list 5 6 9 9) (list 6 7 1 1) (list 6 7 2 2) (list 6 7 3 3) (list 7 8 11 11) (list 7 8 10 10) (list 7 8 9 9) (list 8 9 1 1) (list 8 9 2 2) (list 8 9 3 3) (list 9 10 11 11) (list 9 10 10 10) (list 9 10 9 9) (list 10 11 1 1) (list 10 11 2 2) (list 10 11 3 3) (list 11 12 11 11) (list 11 12 10 10) (list 11 12 9 9) (list 12 13 1 1) (list 12 13 2 2) (list 12 13 3 3) (list 13 14 11 11) (list 13 14 10 10) (list 13 14 9 9) (list 15 15 0 4) (list 15 15 8 12) (list 16 16 0 4) (list 16 16 8 12) (list 17 17 0 4) (list 17 17 8 12)) nil)
       (DrawLoadScheduleDividerAt layoutName 1.3750 12.9625 nil)
     )
    )
    ((= name "E-03.3")
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: E-03.3 - VOLTAGE DROP" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LLOAD CALCULATION-05\\l}" 1.3750 22.8750 0.25 9.5)
     (AddTextToLayout layoutName "{\\fVerdana|b1|i0|c0|p34;\\LVOLTAGE DROP CALCULATIONS\\l}" 1.3750 13.0625 0.25 9.5)
     (if (not (CustomTableAtCoordinateExists layoutName 14.5000 19.5000))
       (InsertCustomTableAt layoutName "{\\fArial|b0;VOLTAGE DROP CALCULATIONS}" 14.5000 19.5000 29.6875 6.0375 17 13 (list 3.7000 3.7000 1.3000 2.4000 1.6000 1.6000 1.9000 1.8000 2.5000 1.3000 2.6000 2.6000 2.6875) (list "SOURCE" "TERMINATION" "TAG" "CONDUIT TYPE" "CURRENT" "VOLTAGE" "LENGTH (FT)" "# SETS PARALLEL" "CONDUCTOR" "MATERIAL" "R @75°C (Ω/FT)" "R @2%DB (Ω/FT)" "%V.DROP") (list (list "TRANSFORMER" "EV DISTRIBUTION PANEL 01" "1" "PVC" "640 A" "480V" "15 FT" "3" "300 KCMIL" "CU" "0.000049" "0.000043" "0.05%") (list "EV DISTRIBUTION PANEL 01" "STEP-DOWN TRANSFORMER 2" "2" "PVC" "320 A" "208V" "20 FT" "2" "3/0 AWG" "CU" "0.000082" "0.000072" "0.19%") (list "EV DISTRIBUTION PANEL 01" "STEP-DOWN TRANSFORMER 2" "2" "PVC" "320 A" "208V" "20 FT" "2" "3/0 AWG" "CU" "0.000082" "0.000072" "0.19%") (list "STEP-DOWN TRANSFORMER 2" "EVA" "3" "PVC" "320 A" "208V" "60 FT" "1" "350 KCMIL" "CU" "0.000043" "0.000038" "0.61%") (list "STEP-DOWN TRANSFORMER 2" "EVB" "3" "PVC" "320 A" "208V" "185 FT" "1" "350 KCMIL" "CU" "0.000043" "0.000038" "1.87%") (list "STEP-DOWN TRANSFORMER 2" "EVC" "3" "PVC" "320 A" "208V" "290 FT" "1" "350 KCMIL" "CU" "0.000043" "0.000038" "2.93%") (list "STEP-DOWN TRANSFORMER 2" "EVD" "3" "PVC" "320 A" "208V" "330 FT" "1" "350 KCMIL" "CU" "0.000043" "0.000038" "3.33%") (list "EVA" "EV CHARGER 01-12" "4" "PVC" "32 A" "208V" "85 FT" "1" "10 AWG" "CU" "0.001200" "0.001057" "2.39%") (list "EVB" "EV CHARGER 13-24" "4" "PVC" "32 A" "208V" "65 FT" "1" "10 AWG" "CU" "0.001200" "0.001057" "1.83%") (list "EVC" "EV CHARGER 25-36" "4" "PVC" "32 A" "208V" "85 FT" "1" "10 AWG" "CU" "0.001200" "0.001057" "2.39%") (list "EVD" "EV CHARGER 37-48" "4" "PVC" "32 A" "208V" "85 FT" "1" "10 AWG" "CU" "0.001200" "0.001057" "2.39%") (list "MAX VDROP" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "3.33%") (list "AVERAGE VDROP" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "1.65%") (list "MAX TOTAL VDROP" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "5.96%") (list "AVERAGE TOTAL VDROP" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "-" "4.68%")) nil)
     )
    )
    ((or (= name "SS") (= name "SS-01") (= name "SS"))
     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 (list "SHEET: SS - SPEC SHEETS" "PROJECT: CITY OF COMPTON-AYE" "-, -, - -" "DESIGNED BY: -" "REVIEWED BY: -" "REV: -" "MAX. AMBIENT TEMP: 30.5%%dC" "-"))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldDiagram
;; Description: Draws the manual Equipment Details graph (E-03's sldEquipment) once into
;;              ModelSpace, then frames it with a paper-space viewport on E-03.
;; ==========================================================================
(defun InsertEquipmentSldDiagram ()
  (setq *SldNodeBBox* '())
  (EnsureLayerExists "E-SLD-SYMBOLS" 5)
  (EnsureLayerExists "E-SLD-WIRES" 4)
  (PurgeLayerEntities "E-SLD-SYMBOLS")
  (PurgeLayerEntities "E-SLD-WIRES")
  (LogMsg "\n[SLD-EQ] Placing 12 equipment node(s), touching directly — no wires...")
  (InsertEquipmentSldNode "sld-1786808295827" "transformer" "TRANSFORMERS" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 24.5000 "" 0 1 "3Ø 480Y/277V SECONDARY" "TRANSFORMER" nil 0.0000 0.0000 T -105.8125 -188.7970 nil)
  (InsertEquipmentSldNode "sld-1786808297027" "panel" "EVCS_PANEL" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 0.0000 "sld-1786808295827" 0 1 "EVCS 3Ø 480Y/277V PANEL" "EV DISTRIBUTION PANEL 01" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808288100" "stepDownTransformer" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" -11.0000 "sld-1786808297027" 0 1 "3Ø 208Y/120V SECONDARY" "Tag 2" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808298002" "subPanel" "EVCS_PANEL" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" -5.5000 "sld-1786808288100" 0 1 "" "EVA" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808299973" "evCharger" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 0.0000 "sld-1786808298002" 0 1 "" "EV Charger 01-12" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808298228" "subPanel" "EVCS_PANEL" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 5.5000 "sld-1786808288100" 0 1 "" "EVB" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808300197" "evCharger" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 0.0000 "sld-1786808298228" 0 1 "" "EV Charger 13-24" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808292051" "stepDownTransformer" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 11.0000 "sld-1786808297027" 0 1 "3Ø 208Y/120V SECONDARY" "Tag 2" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808486880" "subPanel" "EVCS_PANEL" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" -5.5000 "sld-1786808292051" 0 1 "" "EVC" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808490820" "evCharger" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 0.0000 "sld-1786808486880" 0 1 "" "EV Charger 25-36" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808487688" "subPanel" "EVCS_PANEL" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 5.5000 "sld-1786808292051" 0 1 "" "EVD" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (InsertEquipmentSldNode "sld-1786808491539" "evCharger" "" "" "C:\\Users\\IL010599\\OneDrive - Illumine Industries Private Limited\\00\\PROJECTS\\BLOCKS\\BLOCKS.dwg" 0.0000 "sld-1786808487688" 0 1 "" "EV Charger 37-48" nil 0.0000 0.0000 nil 0.0000 0.0000 nil)
  (CreateEquipmentSldViewport "E-03" 24.5000 -20.0000 60.0000 0.6250 9.0000 31.0000 11.5000)
  (princ)
)

;; ==========================================================================
;; FUNCTION: CreateCustomViewport
;; Description: Creates a viewport of specified size and center in Paper Space
;;              and turns it on.
;; Arguments:   layoutName (STR) - Name of layout.
;;              centerX (REAL) - X-coordinate of viewport center.
;;              centerY (REAL) - Y-coordinate of viewport center.
;;              width (REAL) - Width of viewport.
;;              height (REAL) - Height of viewport.
;; Returns:     None
;; ==========================================================================
(defun CreateCustomViewport (layoutName centerX centerY width height / acadObj doc layouts lay block centerPt vport)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq centerPt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill centerPt (list centerX centerY 0.0))
  
  (princ (strcat "\nCreating custom viewport on layout: " layoutName))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq vport (vla-addpviewport block centerPt width height))
       (vla-put-viewporton vport :vlax-true)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetupLayoutViewport
;; Description: Checks if any viewport with ID > 1 exists. If none exist,
;;              deletes default viewports and creates the custom one.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun SetupLayoutViewport (layoutName / acadObj doc layouts lay block ename dxfNum)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbViewport")
      (progn
        (setq ename (vlax-vla-object->ename ent))
        (setq dxfNum (cdr (assoc 69 (entget ename))))
        (if (and dxfNum (> dxfNum 1))
          (progn
            (princ (strcat "\nDeleting viewport (No. " (itoa dxfNum) ") on layout: " layoutName))
            (vl-catch-all-apply 'vla-delete (list ent))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ZoomExtentsAllLayouts
;; Description: Switches to each layout in the list and zooms to extents to 
;;              beautifully fit the sheet in BricsCAD. Restores active tab to G-01.
;; Arguments:   lst (LIST) - List of layout name strings.
;; Returns:     None
;; ==========================================================================
(defun ZoomExtentsAllLayouts (lst / oldCmdEcho oldCtab pt1 pt2)
  (setq oldCmdEcho (getvar "CMDECHO"))
  (setvar "CMDECHO" 0)
  (setq oldCtab (getvar "CTAB"))
  
  (setq pt1 '(-1.59 24.87 0.0))
  (setq pt2 '(37.74 -1.4 0.0))
  
  (princ "\nFitting layout sheets to screen (Zoom Window)...")
  (foreach name lst
    (if (LayoutExists name)
      (progn
        (setvar "CTAB" name)
        (vl-catch-all-apply 'vl-cmdf (list "_.zoom" "_window" pt1 pt2))
        (SetupLayoutViewport name)
      )
    )
  )
  
  ;; Restore G-01 cover sheet as active
  (if (LayoutExists "G-01")
    (setvar "CTAB" "G-01")
    (if (LayoutExists oldCtab)
      (setvar "CTAB" oldCtab)
    )
  )
  (setvar "CMDECHO" oldCmdEcho)
  (princ)
)

;; ==========================================================================
;; FUNCTION: CreateLayouts
;; Description: Creates specified layouts and enforces their exact sequence 
;;              by configuring their ActiveX TabOrder property.
;; Arguments:   lst (LIST) - A list of layout name strings in desired order.
;; Returns:     None
;; ==========================================================================
(defun CreateLayouts (lst / acadObj doc layouts lay count)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  ;; TabOrder index starts at 1 for Paper Space (Model space is always index 0)
  (setq count 1)
  
  (foreach name lst
    (if (not (LayoutExists name))
      (progn
        (princ (strcat "\nCreating layout " name "..."))
        (setq lay (vla-add layouts name))
        ;; Assign precise TabOrder to enforce display sequence on layout bar
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
        (princ (strcat "\nLayout " name " created."))
      )
      (progn
        ;; If the layout already exists, retrieve it and adjust its TabOrder
        (princ (strcat "\nLayout " name " already exists. Preserving and ordering..."))
        (setq lay (GetLayout name))
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
      )
    )
    (setq count (1+ count))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureDrawingUnits
;; Description: Configures linear/angular formats, units, and imperial settings.
;; ==========================================================================
(defun ConfigureDrawingUnits ()
  (vl-catch-all-apply 'setvar (list "MEASUREMENT" 0)) ; Imperial
  (vl-catch-all-apply 'setvar (list "INSUNITS" 1))     ; Inches
  (vl-catch-all-apply 'setvar (list "LUNITS" 4))       ; Architectural
  (vl-catch-all-apply 'setvar (list "LUPREC" 4))       ; 1/16" precision
  (vl-catch-all-apply 'setvar (list "AUNITS" 0))       ; Decimal Degrees
  (vl-catch-all-apply 'setvar (list "AUPREC" 2))       ; 2 decimal places
  ;; CREATEVIEWPORTS (not LAYOUTCREATEVIEWPORT, which isn't a real BricsCAD sysvar and silently
  ;; no-ops behind vl-catch-all-apply) is the actual switch for "auto-add a viewport to every new
  ;; layout" — an app-level REGISTRY setting (On by default), not saved per-drawing, so this fix
  ;; sticks for the whole BricsCAD install going forward, not just this run. This is what was
  ;; letting BricsCAD keep re-adding a floating viewport to empty title-block sheets (SetupLayoutViewport
  ;; below only ever deletes it after the fact, one run at a time — it never stopped BricsCAD from
  ;; re-creating one the next time a user clicks that layout's tab).
  (vl-catch-all-apply 'setvar (list "CREATEVIEWPORTS" 0))
  (princ "\nDrawing units configured: Inches (Architectural, 1/16\" precision).")
)

;; ==========================================================================
;; FUNCTION: Main
;; Description: Orchestrates the automation workflow by purging existing
;;              layouts and recreating the target list in the precise order.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun Main (/ targetLayouts oldError tempLay)
  ;; Reset the verification log so each run's report reflects only that run
  (setq *RunLog* '())

  ;; Save previous global error handler
  (setq oldError *error*)
  
  ;; Define custom local error handler to gracefully intercept issues
  (defun *error* (msg)
    (princ (strcat "\n[ERROR] Automation halted: " msg))
    ;; Restore previous error handler
    (setq *error* oldError)
    (princ)
  )
  
  (princ "\n==================================================")
  (princ "\nStarting CAD layout automation...")
  (princ "\n==================================================")
  
  ;; Configure units and measurement scale first
  (ConfigureDrawingUnits)
  
  ;; Set standard and custom Drawing Properties (DWGPROPS)
  (SetStandardDwgProp "Title" "CITY OF COMPTON-AYE")
  (SetStandardDwgProp "Subject" "EVCS DESIGN & SIZING")
  (SetStandardDwgProp "Author" "CAD AUTOMATION ENGINE")
  (SetStandardDwgProp "Comments" ", ,  ")
  ;; Every scalar Input Tab / General Inputs field, pushed as its own DWG custom property on
  ;; every run (DWG_PROP_FIELDS in lispGenerator.ts) — any of them can be referenced anywhere in
  ;; the drawing via an AutoCAD FIELD (%<\AcVar CustomDocumentProperty.<PropName>>%), the same
  ;; pattern already used for MaxAmbientTemp in the Right Side Title Block + Wire Calculations,
  ;; without duplicating a value as independent literal text in more than one place.
  (SetCustomDwgProp "ProjectName" "CITY OF COMPTON-AYE")
  (SetCustomDwgProp "Address" "")
  (SetCustomDwgProp "City" "")
  (SetCustomDwgProp "State" "")
  (SetCustomDwgProp "Zip" "")
  (SetCustomDwgProp "SiteCoordinates" "")
  (SetCustomDwgProp "County" "")
  (SetCustomDwgProp "PermittingAuthority" "")
  (SetCustomDwgProp "Utility" "")
  (SetCustomDwgProp "EVChargerName" "DUAL-PORT EVSE-240V")
  (SetCustomDwgProp "EVChargerModel" "CPF50-L18")
  (SetCustomDwgProp "Manufacturer" "CHARGEPOINT")
  (SetCustomDwgProp "TransformerStatus" "")
  (SetCustomDwgProp "TransformerRating" "")
  (SetCustomDwgProp "TransformerPhase" "")
  (SetCustomDwgProp "TransformerVoltage" "")
  (SetCustomDwgProp "MeterStatus" "")
  (SetCustomDwgProp "MeterRating" "")
  (SetCustomDwgProp "MeterPhase" "")
  (SetCustomDwgProp "MeterVoltage" "")
  (SetCustomDwgProp "CodeStandard" "")
  (SetCustomDwgProp "NECYear" "")
  (SetCustomDwgProp "MaxAmbientTemp" "30.5")
  (SetCustomDwgProp "MinAmbientTemp" "")
  (SetCustomDwgProp "CECYear" "")
  (SetCustomDwgProp "CBCYear" "")
  (SetCustomDwgProp "CFCYear" "")
  (SetCustomDwgProp "IBCYear" "")
  (SetCustomDwgProp "IFCYear" "")
  (SetCustomDwgProp "ADARequired" "")
  (SetCustomDwgProp "NumEVCS" "")
  (SetCustomDwgProp "EVCSMfgModel" "")
  (SetCustomDwgProp "EVCSMounting" "")
  (SetCustomDwgProp "PedestalQty" "")
  (SetCustomDwgProp "BollardQty" "")
  (SetCustomDwgProp "SignageQty" "")
  (SetCustomDwgProp "NumAccessibleEVCS" "")
  (SetCustomDwgProp "ASCE" "")
  (SetCustomDwgProp "WindSpeed" "")
  (SetCustomDwgProp "SnowLoad" "")
  (SetCustomDwgProp "WindExposureCat" "")
  (SetCustomDwgProp "RiskCategory" "")
  (SetCustomDwgProp "ProjectNum" "")
  (SetCustomDwgProp "APN" "")
  (SetCustomDwgProp "DesignerName" "")
  (SetCustomDwgProp "ReviewerName" "")
  (SetCustomDwgProp "RevType" "")
  
  ;; Define target layouts in the exact order requested
  (setq targetLayouts '(
    "G-01"
    "G-02"
    "A-01"
    "E-01"
    "E-02"
    "E-03"
    "E-03.1"
    "E-03.2"
    "E-03.3"
    "SS"
  ))
  
  ;; 1. Erase non-Model layouts
  (DeleteExistingLayouts)
  
  ;; 2. Construct layout structure in sequential order
  (CreateLayouts targetLayouts)
  
  ;; 3. Add layout-specific text titles/watermarks
  ;; (if (LayoutExists "G-01")
  ;;   (progn
  ;;     (AddTextToLayout "G-01" "COVER SHEET" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "G-01" "Scale: 1:1" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "G-02")
  ;;   (progn
  ;;     (AddTextToLayout "G-02" "GENERAL NOTES" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "G-02" "Scale: 1:1" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "A-01")
  ;;   (progn
  ;;     (AddTextToLayout "A-01" "SITE PLAN" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "A-01" "Scale: 1/4\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-01")
  ;;   (progn
  ;;     (AddTextToLayout "E-01" "ENLARGED SITE PLAN" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-01" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-02")
  ;;   (progn
  ;;     (AddTextToLayout "E-02" "MOUNTING DETAILS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-02" "Scale: 1/2\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03")
  ;;   (progn
  ;;     (AddTextToLayout "E-03" "ELECTRICAL DIAGRAM AND CALCULATIONS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03.1")
  ;;   (progn
  ;;     (AddTextToLayout "E-03.1" "LOAD CALCULATIONS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03.1" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03.2")
  ;;   (progn
  ;;     (AddTextToLayout "E-03.2" "LOAD CALCULATIONS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03.2" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "E-03.3")
  ;;   (progn
  ;;     (AddTextToLayout "E-03.3" "VOLTAGE DROP" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "E-03.3" "Scale: N.T.S." 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; (if (LayoutExists "SS")
  ;;   (progn
  ;;     (AddTextToLayout "SS" "SPEC SHEETS" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "SS" "Scale: 1/4\" = 1'-0\"" 18.0 10.0 0.8)
  ;;   )
  ;; )

  ;; 4a. Title Block project information (G-01)
  (if (LayoutExists "G-01")
  (AddTextToLayout "G-01" "CITY OF COMPTON-AYE ELECTRIC VEHICLE CHARGING STATION , , , " 0.0 0.0 0.9 nil)
)

  ;; 3b. Insert the Equipment Details SLD (manual graph, E-03) once into model space + viewport
  (InsertEquipmentSldDiagram)

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout — vla-delete on a Layout object has been flaky before in this
  ;; codebase (see the same caveat in DeleteExistingLayouts), so this verifies the delete actually
  ;; took instead of trusting a silently-swallowed vl-catch-all-apply, retries once (CTAB forced
  ;; back to G-01 first in case it drifted), and logs a WARNING to the verification report if it's
  ;; still there — so a leftover "CAD_Automation_Temp" tab shows up as a visible, diagnosable line
  ;; instead of a silent recurring mystery.
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (progn
      (vl-catch-all-apply 'vla-delete (list tempLay))
      (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
        (progn
          (vl-catch-all-apply '(lambda () (setvar "CTAB" "G-01")))
          (vl-catch-all-apply 'vla-delete (list tempLay))
          (if (GetLayout "CAD_Automation_Temp")
            (LogMsg "\n[LAYOUT] WARNING: Could not delete temporary layout 'CAD_Automation_Temp' after 2 attempts — it will show as an extra sheet tab. Close any floating viewport on it and delete it manually (right-click the tab > Delete), then re-run MAIN.")
          )
        )
      )
    )
  )

  ;; 6. Write the verification report (block imports, warnings from this run)
  (WriteVerificationReport)

  (princ "\n==================================================")
  (princ "\nAutomation complete.")
  (princ "\nType 'CITY_OF_COMPTON_AYE_SETUP' or 'CITY_OF_COMPTON_AYE_MAIN' at any time to rerun.")
  (princ "\n==================================================")

  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:CITY_OF_COMPTON_AYE_SETUP & C:CITY_OF_COMPTON_AYE_MAIN
;; Description: Registers this project's own command keywords within the BricsCAD session — named
;; from the project name (see projectCommandSlug in lispGenerator.ts) so this file's commands never
;; collide with another project's .lsp loaded into the same session.
;; ==========================================================================
(defun c:CITY_OF_COMPTON_AYE_SETUP ()
  (Main)
  (princ)
)

(defun c:CITY_OF_COMPTON_AYE_MAIN ()
  (Main)
  (princ)
)

(defun c:CITY_OF_COMPTON_AYE_RL ()
  (load "C:/Users/janan/OneDrive/Desktop/00/15-08-2026/bricscad-autolisp-workspace-main 10/bricscad-autolisp-workspace-main/generate_sheets.lsp")
  (princ "\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\n[SUCCESS] CITY_OF_COMPTON_AYE project LISP loaded successfully.")
(princ "\nType 'CITY_OF_COMPTON_AYE_SETUP' or 'CITY_OF_COMPTON_AYE_MAIN' to execute drawing automation.")
(princ)
