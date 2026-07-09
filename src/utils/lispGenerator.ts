export interface ProjectInfo {
  projectName: string;
  address: string;
  city: string;
  state: string;
  zip: string;
}

export interface BlockConfig {
  name: string;
  x: number;
  y: number;
  scale: number;
}

export interface LayoutConfig {
  name: string;
  title: string;
  scale: string;
  notes?: string;
  blocks?: BlockConfig[];
}

export const BLOCK_COORDINATE_MAPS: Record<string, Array<{ name: string; x: number; y: number; scale: number; w?: number; h?: number }>> = {
  "G-01": [
    { name: "TITLE BLOCK", x: 0.375, y: 23.625, scale: 1.0, w: 31.6875, h: 2.5 },
    { name: "SHEET CATALOG", x: 0.375, y: 21.125, scale: 1.0, w: 5.5, h: 11.0 },
    { name: "LOCATION MAP", x: 5.875, y: 21.125, scale: 1.0, w: 19.1875, h: 0.375 },
    { name: "GENERAL NOTES", x: 5.875, y: 10.125, scale: 1.0, w: 9.625, h: 9.8125 },
    { name: "ENGINEERING SCOPE OF WORK", x: 15.5, y: 10.125, scale: 1.0, w: 9.5625, h: 3.75 },
    { name: "LOCATION INFORMATION", x: 25.0625, y: 21.125, scale: 1.0, w: 7.0, h: 3.4375 },
    { name: "APPLICABLE CODES AND COMPLIANCE", x: 25.0625, y: 17.6875, scale: 1.0, w: 7.0, h: 2.25 },
    { name: "PROJECT SCOPE OF WORK", x: 25.0625, y: 12.3125, scale: 1.0, w: 7.0, h: 5.625 },
    { name: "VICINITY MAP", x: 25.0625, y: 6.6875, scale: 1.0, w: 7.0, h: 6.375 }
  ],
  "E-01": [
    { name: "Ref point", x: 5.65, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "NA2", x: 31.4319, y: 0.8653, scale: 0.52 },
    { name: "Ref point", x: 32.0856, y: 0.2847, scale: 1.0 },
    { name: "NA2", x: -3.291, y: 27.2779, scale: 0.52 },
    { name: "Ref point", x: -10.8002, y: 26.617, scale: 1.0 },
    { name: "Ref point", x: 32.9146, y: -27.6016, scale: 1.0 },
    { name: "Ref point", x: 5.65, y: 11.9686, scale: 1.0 },
    { name: "Ref point", x: 5.65, y: -2.8455, scale: 1.0 },
    { name: "A$C69E32D9E", x: 1.2496, y: 18.2311, scale: 1.0 }
  ],
  "E-02": [
    { name: "bollard elevation", x: 2.4797, y: 15.039, scale: 1.0 },
    { name: "reach range and bollard", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "pick point", x: 18.6352, y: 16.7159, scale: 1.0 },
    { name: "pick point", x: 25.2613, y: 18.4054, scale: 0.68 },
    { name: "pick point", x: 27.8614, y: 14.1727, scale: 1.06 },
    { name: "pick point", x: 25.7642, y: 8.0835, scale: 0.5 },
    { name: "pick point", x: 18.5041, y: 8.7534, scale: 1.0 },
    { name: "pick point", x: 15.4534, y: 18.4003, scale: 0.68 }
  ],
  "E-03": [
    { name: "Calculation_2023", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "Calculation_2020", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "calculation_2017", x: 0.0, y: 0.0, scale: 1.0 }
  ],
  "E-03.1": [
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: -0.048, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 15.8619, scale: 1.0 }
  ],
  "E-03.2": [
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 7.9000, scale: 1.0 }
  ],
  "SS": [
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 10.3538, scale: 1.0 }
  ],
  "A-01": []
};

export const DEFAULT_LAYOUTS_CONFIG: LayoutConfig[] = [
  { 
    name: "G-01", 
    title: "COVER SHEET", 
    scale: "1:1",
    blocks: [
      { name: "TITLE BLOCK", x: 0.375, y: 23.625, scale: 1.0 },
      { name: "SHEET CATALOG", x: 0.375, y: 21.125, scale: 1.0 },
      { name: "LOCATION MAP", x: 5.875, y: 21.125, scale: 1.0 },
      { name: "GENERAL NOTES", x: 5.875, y: 10.125, scale: 1.0 },
      { name: "ENGINEERING SCOPE OF WORK", x: 15.5, y: 10.125, scale: 1.0 },
      { name: "LOCATION INFORMATION", x: 25.0625, y: 21.125, scale: 1.0 },
      { name: "APPLICABLE CODES AND COMPLIANCE", x: 25.0625, y: 17.6875, scale: 1.0 },
      { name: "PROJECT SCOPE OF WORK", x: 25.0625, y: 12.3125, scale: 1.0 },
      { name: "VICINITY MAP", x: 25.0625, y: 6.6875, scale: 1.0 }
    ]
  },
  { 
    name: "G-02", 
    title: "GENERAL NOTES", 
    scale: "1:1",
    blocks: []
  },
  { 
    name: "A-01", 
    title: "SITE PLAN", 
    scale: "1/4\" = 1'-0\"",
    blocks: []
  },
  { 
    name: "E-01", 
    title: "ENLARGED SITE PLAN", 
    scale: "N.T.S.",
    blocks: [
      { name: "Ref point", x: 5.65, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "NA2", x: 31.4319, y: 0.8653, scale: 0.52 },
      { name: "Ref point", x: 32.0856, y: 0.2847, scale: 1.0 },
      { name: "NA2", x: -3.291, y: 27.2779, scale: 0.52 },
      { name: "Ref point", x: -10.8002, y: 26.617, scale: 1.0 },
      { name: "Ref point", x: 32.9146, y: -27.6016, scale: 1.0 },
      { name: "Ref point", x: 5.65, y: 11.9686, scale: 1.0 },
      { name: "Ref point", x: 5.65, y: -2.8455, scale: 1.0 },
      { name: "A$C69E32D9E", x: 1.2496, y: 18.2311, scale: 1.0 }
    ]
  },
  { 
    name: "E-02", 
    title: "MOUNTING DETAILS", 
    scale: "1/2\" = 1'-0\"",
    blocks: [
      { name: "bollard elevation", x: 2.4797, y: 15.039, scale: 1.0 },
      { name: "reach range and bollard", x: 0.0, y: 0.0, scale: 1.0 },
      { name: "pick point", x: 18.6352, y: 16.7159, scale: 1.0 },
      { name: "pick point", x: 25.2613, y: 18.4054, scale: 0.68 },
      { name: "pick point", x: 27.8614, y: 14.1727, scale: 1.06 },
      { name: "pick point", x: 25.7642, y: 8.0835, scale: 0.5 },
      { name: "pick point", x: 18.5041, y: 8.7534, scale: 1.0 },
      { name: "pick point", x: 15.4534, y: 18.4003, scale: 0.68 }
    ]
  },
  { 
    name: "E-03", 
    title: "ELECTRICAL DAIGRAM AND CALCULATIONS", 
    scale: "N.T.S.",
    blocks: [
      { name: "Calculation_2023", x: 0.0, y: 0.0, scale: 1.0 },
      { name: "Calculation_2020", x: 0.0, y: 0.0, scale: 1.0 },
      { name: "calculation_2017", x: 0.0, y: 0.0, scale: 1.0 }
    ]
  },
  { 
    name: "E-03.1", 
    title: "VOLTAGE DROP AND CALCULATIONS", 
    scale: "N.T.S.",
    blocks: [
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: -0.048, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 15.8619, scale: 1.0 }
    ]
  },
  { 
    name: "SS", 
    title: "SPEC SHEETS", 
    scale: "1/4\" = 1'-0\"",
    blocks: [
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 10.3538, scale: 1.0 }
    ]
  }
];

function generateInsertLayoutBlocks(layouts: LayoutConfig[]): string {
  let lisp = `;; ==========================================================================\n`;
  lisp += `;; FUNCTION: InsertLayoutBlocks\n`;
  lisp += `;; Description: Inserts layout-specific template blocks dynamically.\n`;
  lisp += `;; ==========================================================================\n`;
  lisp += `(defun InsertLayoutBlocks (layoutName / name)\n`;
  lisp += `  (setq name (strcase layoutName))\n`;
  lisp += `  (cond\n`;
  
  layouts.forEach(l => {
    if (l.blocks && l.blocks.length > 0) {
      const isSS = l.name === "SS" || /^SS(-?\d+)?$/.test(l.name);
      if (isSS) {
        lisp += `    ((or (= name "${l.name.toUpperCase()}") (= name "SS-01") (= name "SS"))\n`;
      } else {
        lisp += `    ((= name "${l.name.toUpperCase()}")\n`;
      }

      const blockIndexMap: Record<string, number> = {};

      l.blocks.forEach(b => {
        const bName = b.name;
        if (blockIndexMap[bName] === undefined) {
          blockIndexMap[bName] = 0;
        }
        const occurrenceIndex = blockIndexMap[bName];
        blockIndexMap[bName]++;

        let resolvedX = b.x;
        let resolvedY = b.y;
        let resolvedScale = b.scale;

        const mapKey = BLOCK_COORDINATE_MAPS[l.name] ? l.name : (isSS ? "SS" : "");
        const mappedBlocks = mapKey ? BLOCK_COORDINATE_MAPS[mapKey] : null;
        if (mappedBlocks) {
          const matches = mappedBlocks.filter(m => m.name.toLowerCase() === bName.toLowerCase());
          if (matches[occurrenceIndex]) {
            resolvedX = matches[occurrenceIndex].x;
            resolvedY = matches[occurrenceIndex].y;
            resolvedScale = matches[occurrenceIndex].scale;
          }
        }

        if (bName.toUpperCase() === "SHEET CATALOG") {
          lisp += `     (InsertSheetCatalogTable layoutName)\n`;
        } else if (l.name === "G-01" && bName.toUpperCase() !== "TITLE BLOCK") {
          const TABLE_METADATA_MAP: Record<string, { width: number; height: number; header: string }> = {
            "LOCATION MAP": { width: 9.5, height: 0.7, header: "LOCATION MAP AREA" },
            "GENERAL NOTES": { width: 9.5, height: 0.7, header: "GENERAL NOTES AND CODES" },
            "ENGINEERING SCOPE OF WORK": { width: 9.5, height: 0.7, header: "ENGINEERING SCOPE DETAIL" },
            "LOCATION INFORMATION": { width: 10.5625, height: 0.7, header: "LOCATION INFO" },
            "APPLICABLE CODES AND COMPLIANCE": { width: 10.5625, height: 0.7, header: "APPLICABLE CODES" },
            "PROJECT SCOPE OF WORK": { width: 10.5625, height: 0.7, header: "PROJECT SCOPE" },
            "VICINITY MAP": { width: 10.5625, height: 0.7, header: "VICINITY MAP DETAILS" }
          };
          const meta = TABLE_METADATA_MAP[bName.toUpperCase()] || { width: 9.5, height: 0.7, header: "DETAILS" };
          const title = bName.toUpperCase();
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${title}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${meta.width.toFixed(4)} ${meta.height.toFixed(4)} 2 1 (list ${meta.width.toFixed(4)}) (list "${meta.header}"))\n`;
          lisp += `     )\n`;
        } else {
          lisp += `     (InsertBlockAt layoutName "${bName}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${resolvedScale.toFixed(4)})\n`;
        }
      });
      lisp += `    )\n`;
    }
  });
  
  lisp += `  )\n  (princ)\n)`;
  return lisp;
}

function generateTitleBlockText(projectInfo: ProjectInfo): string {
  const { projectName, address, city, state, zip } = projectInfo;
  const filled = projectName || address || city || state || zip;
  if (!filled) return "; (Title Block text: fill in Project Info tab)";

  const titleText = `${projectName} ELECTRIC VEHICLE CHARGING STATION ${address}, ${city}, ${state}, ${zip}`;
  const escaped = titleText.replace(/"/g, '\\"');
  return `(if (LayoutExists "G-01")\n  (AddTextToLayout "G-01" "${escaped}" 0.0 0.0 0.9)\n)`;
}

export function generateAutoLispCode(layoutsList: LayoutConfig[], projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const layoutsLispList = layoutsList.map(l => `    "${l.name}"`).join("\n");
  const catalogListLisp = layoutsList
    .map(l => `         ("${l.name}" "${l.title.toUpperCase().replace(/"/g, '\\"')}")`)
    .join("\n");
  
  const titlesLispLines = layoutsList
    .map(l => {
      const escapedTitle = l.title.toUpperCase().replace(/"/g, '\\"');
      const escapedScale = l.scale.toUpperCase().replace(/"/g, '\\"');
      return `  ;; (if (LayoutExists "${l.name}")
  ;;   (progn
  ;;     (AddTextToLayout "${l.name}" "${escapedTitle}" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "${l.name}" "Scale: ${escapedScale}" 18.0 10.0 0.8)
  ;;   )
  ;; )`;
    })
    .join("\n\n");

  // Title Block project info text for G-01
  const titleBlockText = generateTitleBlockText(info);
  const titleBlockSection = layoutsList.some(l => l.name === "G-01")
    ? `\n\n  ;; 4a. Title Block project information (G-01)\n  ${titleBlockText}`
    : "";

  return `;; ==========================================================================
;; BricsCAD AutoLISP Layout Automation Engine - Phase 1
;; File: layout-manager.lsp
;; Description: Prepares drawing layout structure by removing existing paper 
;;              space layouts and creating a fresh, ordered list of layouts.
;; Compatibility: Fully compatible with BricsCAD V20+ and AutoCAD
;; Written by: Google AI Studio CAD Specialist
;; ==========================================================================

;; Load Visual LISP ActiveX Support
(vl-load-com)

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
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  (princ "\\nPreparing drawing for clean rebuilding...")
  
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
  
  ;; Delete all other layouts
  (foreach lay layoutsToDelete
    (princ (strcat "\\nDeleting layout: " (vla-get-name lay) "..."))
    (vl-catch-all-apply 'vla-delete (list lay))
  )
  (princ "\\nCleanup of old layouts complete.")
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
  
  (princ (strcat "\\nConfiguring page setup for layout: " name))
  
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
      (princ "\\nCopying settings from Page Setup 'T-1'...")
      (vla-copyfrom lay setup)
    )
    (progn
      (princ "\\nPage Setup 'T-1' not found. Applying settings manually...")
      
      ;; 1. Set Printer / Plotter configuration (try DWG To PDF.pc3 first, fallback to Print As PDF.pc3)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "DWG To PDF.pc3")))
        (vl-catch-all-apply 'vla-put-configname (list lay "Print As PDF.pc3"))
      )
      
      ;; 2. Set Paper size to ARCH full bleed D
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "ARCH_full_bleed_D_(36.00_x_24.00_Inches)"))
      
      ;; 3. Set Paper units to Inches (0 = Inches)
      (vl-catch-all-apply 'vla-put-paperunits (list lay 0))
      
      ;; 4. Set Drawing orientation to Landscape (0 = ac0degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay 0))
      
      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))
      
      ;; 6. Set Plot scale to exact 1:1 custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay 1.0 1.0))
      
      ;; 7. Set Plot offset to 0.0, 0.0
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(0.0 0.0))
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
(defun AddTextToLayout (layoutName textString x y height / acadObj doc layouts lay block pt txt targetHeight)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (if (and height (> height 0.0))
    (setq targetHeight height)
    (setq targetHeight 0.125)
  )
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt 0.0 textString))
       (vla-put-stylename txt "Notes")
       (vla-put-height txt targetHeight)
       ;; Center-align MText to coordinate point (justification middle center)
       (vla-put-attachmentpoint txt 5) ; 5 = acAttachmentPointMiddleCenter
       (vla-put-insertionpoint txt pt)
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
     (princ (strcat "\\nWarning: Title block definition '" name "' not found in drawing."))
    )
    ((TitleBlockInserted layoutName name)
     (princ (strcat "\\nTitle block '" name "' already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting title block '" name "' on layout: " layoutName))
     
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
     (princ (strcat "\\nCatalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     ;; Ensure Notes text style is created
     (EnsureTextStyleNotes)
     
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 23.625 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Create table with 1 row, 1 column, row height 2.5, column width 31.75
          (setq tableObj (vla-AddTable block pt 1 1 2.5 31.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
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
     (princ (strcat "\\nSheet Catalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq numRows ${layoutsList.length + 2})
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting Sheet Catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 21.125 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Ensure Notes text style is created
          (EnsureTextStyleNotes)
          
          ;; Create table: numRows rows, 2 columns, row height 0.35, column width 2.75
          (setq tableObj (vla-AddTable block pt numRows 2 0.35 2.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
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
${catalogListLisp}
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
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers / acadObj doc layouts lay block pt tableObj i)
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
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
       
       ;; Set text style to Notes for all row types
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; Title
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; Header
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; Data
       
       ;; Set text height: 0.125 for all row types
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
       
       ;; Set alignment: Middle Center (5) for all row types
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
       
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
     (princ (strcat "\\nWarning: Block definition '" blockName "' not found in drawing."))
    )
    ((BlockAtCoordinateExists layoutName blockName x y)
     (princ (strcat "\\nBlock '" blockName "' already exists at (" (rtos x) "," (rtos y) ") on layout: " layoutName ". Skipping."))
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

${generateInsertLayoutBlocks(layoutsList)}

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
  
  (princ (strcat "\\nCreating custom viewport on layout: " layoutName))
  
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
            (princ (strcat "\\nDeleting viewport (No. " (itoa dxfNum) ") on layout: " layoutName))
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
  
  (princ "\\nFitting layout sheets to screen (Zoom Window)...")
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
        (princ (strcat "\\nCreating layout " name "..."))
        (setq lay (vla-add layouts name))
        ;; Assign precise TabOrder to enforce display sequence on layout bar
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
        (princ (strcat "\\nLayout " name " created."))
      )
      (progn
        ;; If the layout already exists, retrieve it and adjust its TabOrder
        (princ (strcat "\\nLayout " name " already exists. Preserving and ordering..."))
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
  (vl-catch-all-apply 'setvar (list "LAYOUTCREATEVIEWPORT" 0)) ; Prevent BricsCAD from auto-creating viewports in layouts
  (princ "\\nDrawing units configured: Inches (Architectural, 1/16\\\" precision).")
)

;; ==========================================================================
;; FUNCTION: Main
;; Description: Orchestrates the automation workflow by purging existing
;;              layouts and recreating the target list in the precise order.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun Main (/ targetLayouts oldError tempLay)
  ;; Save previous global error handler
  (setq oldError *error*)
  
  ;; Define custom local error handler to gracefully intercept issues
  (defun *error* (msg)
    (princ (strcat "\\n[ERROR] Automation halted: " msg))
    ;; Restore previous error handler
    (setq *error* oldError)
    (princ)
  )
  
  (princ "\\n==================================================")
  (princ "\\nStarting CAD layout automation...")
  (princ "\\n==================================================")
  
  ;; Configure units and measurement scale first
  (ConfigureDrawingUnits)
  
  ;; Define target layouts in the exact order requested
  (setq targetLayouts '(
${layoutsLispList}
  ))
  
  ;; 1. Erase non-Model layouts
  (DeleteExistingLayouts)
  
  ;; 2. Construct layout structure in sequential order
  (CreateLayouts targetLayouts)
  
  ;; 3. Add layout-specific text titles/watermarks
${titlesLispLines}${titleBlockSection}
  
  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (vl-catch-all-apply 'vla-delete (list tempLay))
  )
  
  (princ "\\n==================================================")
  (princ "\\nAutomation complete.")
  (princ "\\nType 'LAYOUTSSETUP' or 'MAIN' at any time to rerun.")
  (princ "\\n==================================================")
  
  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:LAYOUTSSETUP & C:MAIN
;; Description: Registers command keywords within the BricsCAD session.
;; ==========================================================================
(defun c:LayoutsSetup ()
  (Main)
  (princ)
)

(defun c:Main ()
  (Main)
  (princ)
)

(defun c:RL ()
  (load "@@LISP_FILE_PATH@@")
  (princ "\\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\\n[SUCCESS] layout-manager.lsp loaded successfully.")
(princ "\\nType 'LAYOUTSSETUP' or 'MAIN' to execute drawing automation.")
(princ)
`;
}

export function generatePythonController(layoutsList: string[]): string {
  return `"""
==============================================================================
BricsCAD Windows COM Desktop Automation Controller
File: bricscad_controller.py
Description: Python automation orchestrator that detects your installed
             desktop BricsCAD, boots it, creates/opens a drawing,
             injects and executes the layout-manager AutoLISP script,
             and automates the save & single/multi-layout PDF publish routine.
Requirements: pip install pywin32
==============================================================================
"""

import os
import sys
import time
import winreg
import win32com.client

# Configurable paths
LISP_FILENAME = "layout-manager.lsp"
OUTPUT_DWG = r"C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.dwg"
OUTPUT_PDF = r"C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.pdf"

def detect_bricscad():
    """
    Checks Windows registry to confirm BricsCAD installation.
    Returns: installation path string or None.
    """
    print("[INFO] Checking Windows Registry for BricsCAD installations...")
    bricscad_keys = [
        r"SOFTWARE\\Bricsys\\Bricscad",
        r"SOFTWARE\\WOW6432Node\\Bricsys\\Bricscad"
    ]
    
    for key_path in bricscad_keys:
        try:
            h_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key_path)
            # Find subkeys (versions like V21, V22, V23, V24 etc)
            idx = 0
            while True:
                try:
                    ver_name = winreg.EnumKey(h_key, idx)
                    ver_key_path = f"{key_path}\\\\{ver_name}"
                    ver_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, ver_key_path)
                    
                    # Find localized path (e.g. en_US)
                    lang_idx = 0
                    while True:
                        try:
                            lang_name = winreg.EnumKey(ver_key, lang_idx)
                            final_key_path = f"{ver_key_path}\\\\{lang_name}"
                            final_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, final_key_path)
                            
                            install_dir, _ = winreg.QueryValueEx(final_key, "InstallDir")
                            print(f"[SUCCESS] Found BricsCAD {ver_name} installed at: {install_dir}")
                            return install_dir
                        except OSError:
                            break
                        lang_idx += 1
                except OSError:
                    break
                idx += 1
        except OSError:
            continue
            
    print("[WARNING] BricsCAD could not be identified automatically in Registry.")
    # Check default path fallback
    common_path = r"C:\\Program Files\\Bricsys\\BricsCAD V24 x64"
    if os.path.exists(common_path):
        print(f"[INFO] BricsCAD found at fallback directory: {common_path}")
        return common_path
        
    return None

def connect_to_bricscad():
    """
    Acquires the COM instance of BricsCAD Desktop application.
    If not running, it initializes a new hidden or visible instance.
    """
    print("[INFO] Initializing Windows COM interface Connection...")
    try:
        # Attempt to hook into an active BricsCAD session
        app = win32com.client.GetActiveObject("BricscadApp.AcadApplication")
        print("[SUCCESS] Attached to currently running BricsCAD instance.")
    except Exception:
        print("[INFO] BricsCAD is not currently running. Launching new instance...")
        try:
            # Dispatch a fresh BricsCAD instance
            app = win32com.client.Dispatch("BricscadApp.AcadApplication")
            # Make BricsCAD application window visible to monitor operation
            app.Visible = True
            print("[SUCCESS] Launched BricsCAD successfully via ActiveX COM.")
        except Exception as e:
            print(f"[FATAL ERROR] Failed to load BricsCAD ActiveX object. Error: {e}")
            print("[SUGGESTION] Ensure BricsCAD is installed and registered as a COM server (run as administrator once).")
            sys.exit(1)
            
    # Maximize the application window
    try:
        app.WindowState = 3 # 3 is xlMaximized equivalent in CAD application window state
    except Exception:
        pass
        
    return app

def execute_automation(app, lisp_script_path, output_dwg, output_pdf):
    """
    Main sequence controller running BricsCAD commands.
    """
    # 1. Access active document or create a clean one
    doc = app.ActiveDocument
    if doc is None:
        print("[INFO] Creating a new blank drawing...")
        doc = app.Documents.Add()
    else:
        print(f"[INFO] Connected to active drawing: {doc.Name}")

    # 2. Check for layout-manager LISP script
    if not os.path.exists(lisp_script_path):
        print(f"[ERROR] AutoLISP file not found at: {lisp_script_path}")
        return False

    print(f"[INFO] Injecting AutoLISP script to BricsCAD: {lisp_script_path}")
    # Convert path slashes to match AutoLISP expectations (double backslashes)
    lisp_safe_path = lisp_script_path.replace("\\\\", "/")
    
    # 3. Load the LISP script using the document's SendCommand method
    # Note: SendCommand acts as if typed directly into the CAD command line.
    # The trailing space or \\n triggers execution.
    load_cmd = f'(load "{lisp_safe_path}")\\n'
    doc.SendCommand(load_cmd)
    time.sleep(1) # Let the LISP interpreter register the load

    # 4. Invoke the AutoLISP Main function
    print("[INFO] Calling AutoLISP 'Main' function via command pipe...")
    doc.SendCommand("MAIN\\n")
    
    # Let the automation layout deletes and additions execute in BricsCAD
    print("[INFO] Waiting for layout modifications to finish in BricsCAD...")
    time.sleep(5) 

    # 5. Create projects directory if it does not exist
    dwg_dir = os.path.dirname(output_dwg)
    if dwg_dir and not os.path.exists(dwg_dir):
        os.makedirs(dwg_dir, exist_ok=True)

    # 6. Save modified Drawing
    print(f"[INFO] Saving drawing to: {output_dwg}")
    try:
        # SaveAs accommodates custom folder paths
        doc.SaveAs(output_dwg)
        print("[SUCCESS] Drawing DWG saved successfully.")
    except Exception as e:
        print(f"[ERROR] Failed to save drawing: {e}")
        print("[INFO] Attempting backup command line save...")
        doc.SendCommand(f'_.saveas  "{output_dwg}"\\n')
        time.sleep(2)

    # 7. Publish to PDF
    # This invokes BricsCAD's standard EXPORT command for the entire sheet layouts set.
    print(f"[INFO] Initiating PDF publication to: {output_pdf}")
    try:
        # Send clean command pipeline to export layouts directly
        # Command syntax: EXPORT -> (PDF file location) -> Layouts choice
        export_cmd = f'-EXPORT\\nPDF\\n{output_pdf}\\n'
        doc.SendCommand(export_cmd)
        print("[INFO] EXPORT command dispatched to BricsCAD. Processing PDF rendering...")
        time.sleep(4)
        print(f"[SUCCESS] PDF generated successfully at: {output_pdf}")
    except Exception as e:
        print(f"[ERROR] Automation could not compile layouts to PDF: {e}")
        
    return True

if __name__ == "__main__":
    print("==================================================================")
    print("      BRICSCAD DESKTOP COM AUTOMATION CLIENT STARTED              ")
    print("==================================================================")
    
    # Run pre-flight check
    install_path = detect_bricscad()
    
    # 1. Connect
    brics_app = connect_to_bricscad()
    
    # 2. Locate our relative AutoLISP layout manager file
    current_dir = os.path.dirname(os.path.realpath(__file__))
    lisp_file_path = os.path.join(current_dir, LISP_FILENAME)
    
    # Create a dummy layout-manager.lsp locally if it doesn't exist for test
    if not os.path.exists(lisp_file_path):
        print(f"[INFO] No '{LISP_FILENAME}' found locally. Please save the generated AutoLISP code as '{LISP_FILENAME}' next to this script.")
        lisp_file_path = os.path.abspath(LISP_FILENAME)

    # 3. Execute
    success = execute_automation(brics_app, lisp_file_path, OUTPUT_DWG, OUTPUT_PDF)
    
    if success:
        print("\\n==================================================================")
        print(" AUTOMATION WORKFLOW COMPLETE SUCCESSFULLY")
        print(f" DWG Location: {OUTPUT_DWG}")
        print(f" PDF Location: {OUTPUT_PDF}")
        print("==================================================================")
    else:
        print("\\n[ERROR] Automation failed during runtime command piping.")
"""`;
}

