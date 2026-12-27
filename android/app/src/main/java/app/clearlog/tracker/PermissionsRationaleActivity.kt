package app.clearlog.tracker

import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity

class PermissionsRationaleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val bg = Color.parseColor("#0F1419")
        window.statusBarColor = bg
        window.navigationBarColor = bg

        val pad = (24 * resources.displayMetrics.density).toInt()
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
            setBackgroundColor(bg)
            gravity = Gravity.TOP
        }

        val title = TextView(this).apply {
            text = "ClearLog & Health Connect"
            textSize = 22f
            setTextColor(Color.parseColor("#F3F6F9"))
            setPadding(0, 0, 0, (12 * resources.displayMetrics.density).toInt())
        }

        val body = TextView(this).apply {
            text = """
                ClearLog reads only your Heart Rate and Resting Heart Rate records from Android Health Connect (such as data synced automatically by Garmin Connect).

                • Read-only access: ClearLog never writes or modifies Health Connect records.
                • 100% local & private: All heart rate readings and craving/smoking logs stay strictly inside this device. ClearLog has no servers, accounts, analytics, or ads.
                • Purpose: Visualize resting heart rate alongside your smoking trend and compare heart rate before and after logged cravings or smokes.

                You can revoke access anytime from Android Settings → Health Connect.
            """.trimIndent()
            textSize = 15f
            setLineSpacing(4f, 1.15f)
            setTextColor(Color.parseColor("#C2CDD9"))
            setPadding(0, 0, 0, (24 * resources.displayMetrics.density).toInt())
        }

        val btn = Button(this).apply {
            text = "Close"
            setBackgroundColor(Color.parseColor("#2A9D8F"))
            setTextColor(Color.WHITE)
            setOnClickListener { finish() }
        }

        container.addView(title)
        container.addView(body)
        container.addView(btn)

        val scroll = ScrollView(this).apply {
            setBackgroundColor(bg)
            addView(container)
        }
        setContentView(scroll)
    }
}
