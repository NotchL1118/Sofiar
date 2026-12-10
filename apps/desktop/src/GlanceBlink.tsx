import { Eye } from "lucide-react"

/** A brief eye over the Avatar each time Sofia looks at the screen. Remount (new key) to replay. */
export function GlanceBlink() {
  return <div className="glance-blink" role="status" aria-label="Sofia 看了一眼屏幕"><Eye size={15} strokeWidth={2.2} /></div>
}
