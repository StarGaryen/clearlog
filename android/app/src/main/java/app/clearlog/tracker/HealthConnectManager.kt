package app.clearlog.tracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlin.math.roundToInt

object HealthConnectManager {

    val REQUIRED_PERMISSIONS: Set<String> = setOf(
        HealthPermission.getReadPermission(HeartRateRecord::class),
        HealthPermission.getReadPermission(RestingHeartRateRecord::class),
    )

    private const val BUCKET_MS = 5L * 60L * 1000L // 5-minute buckets keep 30d data crisp & fast
    private val DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd")

    fun getSdkStatus(context: Context): Int = HealthConnectClient.getSdkStatus(context)

    fun getSdkStatusName(context: Context): String = when (getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
        else -> "unavailable"
    }

    fun isAvailable(context: Context): Boolean =
        getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE

    fun getClientOrNull(context: Context): HealthConnectClient? =
        if (isAvailable(context)) HealthConnectClient.getOrCreate(context) else null

    suspend fun hasAllPermissions(context: Context): Boolean {
        val client = getClientOrNull(context) ?: return false
        val granted = client.permissionController.getGrantedPermissions()
        return granted.containsAll(REQUIRED_PERMISSIONS)
    }

    suspend fun readHeartRatePayload(context: Context, days: Int, silent: Boolean): JSONObject {
        val client = getClientOrNull(context)
            ?: return JSONObject().put("error", "Health Connect is not available on this device.")

        val end = Instant.now()
        val start = end.minus(days.coerceIn(1, 90).toLong(), ChronoUnit.DAYS)
        val range = TimeRangeFilter.between(start, end)
        val zone = ZoneId.systemDefault()

        // 1. Read all-day heart rate records (paginated) and average into 5-minute buckets
        class Bucket(var sum: Long = 0, var count: Int = 0)
        val buckets = HashMap<Long, Bucket>()

        var hrToken: String? = null
        do {
            val req = ReadRecordsRequest(
                recordType = HeartRateRecord::class,
                timeRangeFilter = range,
                pageToken = hrToken,
            )
            val resp = client.readRecords(req)
            for (record in resp.records) {
                for (sample in record.samples) {
                    val bpm = sample.beatsPerMinute
                    if (bpm in 30..240) {
                        val bTs = (sample.time.toEpochMilli() / BUCKET_MS) * BUCKET_MS
                        val b = buckets.getOrPut(bTs) { Bucket() }
                        b.sum += bpm
                        b.count++
                    }
                }
            }
            hrToken = resp.pageToken
        } while (hrToken != null)

        // 2. Read resting heart rate records (paginated)
        val restingByDay = HashMap<String, Int>()
        var rhrToken: String? = null
        do {
            val req = ReadRecordsRequest(
                recordType = RestingHeartRateRecord::class,
                timeRangeFilter = range,
                pageToken = rhrToken,
            )
            val resp = client.readRecords(req)
            for (record in resp.records) {
                val bpm = record.beatsPerMinute.toInt()
                if (bpm in 30..240) {
                    val dk = record.time.atZone(zone).toLocalDate().format(DATE_FMT)
                    restingByDay[dk] = bpm
                }
            }
            rhrToken = resp.pageToken
        } while (rhrToken != null)

        // 3. Build samples array & per-day stats
        data class DayAcc(var sum: Long = 0, var count: Int = 0, var min: Int = 240, var max: Int = 0)
        val dayAccs = HashMap<String, DayAcc>()
        val samplesArr = JSONArray()

        for (ts in buckets.keys.sorted()) {
            val b = buckets[ts] ?: continue
            val avgBpm = (b.sum.toDouble() / b.count).roundToInt()
            samplesArr.put(JSONObject().put("ts", ts).put("bpm", avgBpm))

            val dk = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate().format(DATE_FMT)
            val acc = dayAccs.getOrPut(dk) { DayAcc() }
            acc.sum += avgBpm
            acc.count++
            if (avgBpm < acc.min) acc.min = avgBpm
            if (avgBpm > acc.max) acc.max = avgBpm
        }

        val allDays = (dayAccs.keys + restingByDay.keys).toSortedSet()
        val dailyArr = JSONArray()
        for (dk in allDays) {
            val acc = dayAccs[dk]
            val rhr = restingByDay[dk]
            val obj = JSONObject().put("dateKey", dk)
            if (rhr != null) obj.put("restingHr", rhr) else obj.put("restingHr", JSONObject.NULL)
            if (acc != null && acc.count > 0) {
                obj.put("minHr", acc.min)
                obj.put("maxHr", acc.max)
                obj.put("avgHr", (acc.sum.toDouble() / acc.count).roundToInt())
            } else {
                obj.put("minHr", JSONObject.NULL)
                obj.put("maxHr", JSONObject.NULL)
                obj.put("avgHr", JSONObject.NULL)
            }
            dailyArr.put(obj)
        }

        return JSONObject()
            .put("samples", samplesArr)
            .put("daily", dailyArr)
            .put("silent", silent)
            .put("syncedAt", System.currentTimeMillis())
    }
}
