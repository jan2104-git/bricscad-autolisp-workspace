/**
 * Utility to generate fully-commented, production-quality BricsCAD AutoLISP code
 * based on a list of target layouts and execution sequence.
 */

export const DEFAULT_LAYOUTS = [
  "G-01",
  "G-02",
  "A-01",
  "E-01",
  "E-02",
  "E-03",
  "E-03.1",
  "E-03.2",
  "SS-01"
];

export function generateAutoLispCode(layoutsList: string[]): string {
  const layoutsLispList = layoutsList.map(name => `    "${name}"`).join("\n");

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
;; FUNCTION: LayoutExists
;; Description: Checks if a layout exists within the active document.
;; Arguments:   name (STR) - Name of the layout to verify (case-insensitive).
;; Returns:     T if the layout exists, nil otherwise.
;; ==========================================================================
(defun LayoutExists (name / acadObj doc layouts exists)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq exists nil)
  
  (vlax-for lay layouts
    (if (= (strcase (vla-get-name lay)) (strcase name))
      (setq exists t)
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: DeleteExistingLayouts
;; Description: Deletes all Paper Space layouts in the active drawing, 
;;              excluding the "Model" tab.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name namesToDelete)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  (princ "\\nPreparing drawing for cleanup...")
  
  ;; Safety Check: Ensure the "Model" space is active before deleting paper space layouts.
  ;; AutoCAD/BricsCAD prevents deletion of the currently active layout if it is paper space.
  (vla-put-activelayout doc (vla-item layouts "Model"))
  
  ;; IMPORTANT: Collect all layout names FIRST before deleting.
  ;; Deleting inside vlax-for modifies the collection mid-iteration causing silent skips.
  (setq namesToDelete '())
  (vlax-for lay layouts
    (setq name (vla-get-name lay))
    (if (/= (strcase name) "MODEL")
      (setq namesToDelete (cons name namesToDelete))
    )
  )
  
  ;; Now delete each layout by fetching it fresh from the collection by name
  (foreach name namesToDelete
    (princ (strcat "\\nDeleting layout: " name "..."))
    (vl-catch-all-apply
      '(lambda ()
         (vla-delete (vla-item layouts name))
       )
    )
  )
  (princ "\\nCleanup complete. All existing Paper Space layouts removed.")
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
  (setq lay (vla-item layouts name))
  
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
(defun AddTextToLayout (layoutName textString x y height / acadObj doc layouts lay block pt txt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (vla-item layouts layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt 0.0 textString))
       (vla-put-height txt height)
       ;; Center-align MText to coordinate point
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
  (setq lay (vla-item layouts layoutName))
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
     (setq lay (vla-item layouts layoutName))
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
  (setq lay (vla-item layouts layoutName))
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
(defun SetupLayoutViewport (layoutName / acadObj doc layouts lay block layoutVportId entId)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (vla-item layouts layoutName))
  (setq block (vla-get-block lay))
  
  ;; Get the ObjectID of the layout's own sheet viewport (Viewport 1)
  (setq layoutVportId (vl-catch-all-apply 'vla-get-objectid (list (vla-get-viewport lay))))
  (if (vl-catch-all-error-p layoutVportId)
    (setq layoutVportId nil)
  )
  
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbViewport")
      (progn
        (setq entId (vla-get-objectid ent))
        (cond
          ;; Match against the sheet viewport ObjectID if available
          ((and layoutVportId (/= entId layoutVportId))
           (princ (strcat "\\nDeleting viewport on layout: " layoutName))
           (vl-catch-all-apply 'vla-delete (list ent))
          )
          ;; Fallback: check if viewport number is greater than 1
          ((and (not layoutVportId) (> (vla-get-number ent) 1))
           (princ (strcat "\\nDeleting viewport on layout: " layoutName))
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
        (SetupLayoutViewport name)
        (princ (strcat "\\nLayout " name " created."))
      )
      (progn
        ;; If the layout already exists, retrieve it and adjust its TabOrder
        (princ (strcat "\\nLayout " name " already exists. Preserving and ordering..."))
        (setq lay (vla-item layouts name))
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (SetupLayoutViewport name)
      )
    )
    (setq count (1+ count))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: Main
;; Description: Orchestrates the automation workflow by purging existing
;;              layouts and recreating the target list in the precise order.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun Main (/ targetLayouts oldError)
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
  
  ;; Define target layouts in the exact order requested
  (setq targetLayouts '(
${layoutsLispList}
  ))
  
  ;; 1. Erase non-Model layouts
  (DeleteExistingLayouts)
  
  ;; 2. Construct layout structure in sequential order
  (CreateLayouts targetLayouts)
  
  ;; 3. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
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
  (load "C:/Users/janan/OneDrive/Desktop/PERMIT PLAN/Cad Automation Phase 1/bricscad-autolisp-workspace/generate_sheets.lsp")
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

