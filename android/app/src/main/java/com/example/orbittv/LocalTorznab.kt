package com.example.orbittv

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

internal data class LocalTorznabCatalogue(val id: String, val label: String, val entries: Int)

/** Private snapshots of user-imported Torznab RSS. Discovery performs no network I/O. */
internal class LocalTorznab(context: Context, private val scope: RequestScope) {
    private val app = context.applicationContext
    private val directory get() = File(app.noBackupFilesDir, "orbit-local-torznab")

    fun configured() = snapshotFiles().isNotEmpty()
    fun hasImported() = snapshotFiles().any { it.nameWithoutExtension != feedId }
    fun hasFeed() = File(directory, "$feedId.jsonl").isFile

    fun catalogues(): List<LocalTorznabCatalogue> = snapshotFiles().mapNotNull { snapshot ->
        readSnapshot(snapshot) { reader ->
            val header = JSONObject(reader.readLine() ?: throw invalidSnapshot())
            LocalTorznabCatalogue(snapshot.nameWithoutExtension, header.getString("label"), header.getInt("count"))
        }
    }.filter { it.id != feedId }

    fun remove(id: String) = synchronized(storageLock) {
        require(catalogueId.matches(id) || id == feedId)
        val file = File(directory, "$id.jsonl")
        AtomicFile(file).delete()
        if (file.exists()) throw ProviderFailure("Android could not remove the local catalogue.", problem = ProviderProblem.FILE)
    }

    fun importCatalogue(label: String, document: InputStream) = saveSnapshot(UUID.randomUUID().toString(),
        label.filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }
            .take(100).trim().ifBlank { "Torznab catalogue" }, readFeed(document))

    fun replaceFeed(rows: List<TorznabReference>) = saveSnapshot(feedId, "Subscribed RSS feed", rows)

    fun readFeed(document: InputStream): List<TorznabReference> {
        val input = document.readNBytes(maxInput + 1)
        scope.check()
        if (input.size > maxInput) throw ProviderFailure("Choose a Torznab RSS file no larger than 2 MB.",
            problem = ProviderProblem.FILE)
        val response = parseFeed(input)
        val rows = response.optJSONArray("rows") ?: throw when (response.optString("error")) {
            "too_many_items" -> ProviderFailure("Choose a Torznab RSS file with no more than 2,000 items.",
                problem = ProviderProblem.FILE)
            "invalid_feed" -> ProviderFailure("Choose a valid UTF-8 Torznab RSS file with torrent references.",
                problem = ProviderProblem.INCOMPATIBLE)
            else -> runtimeFailure()
        }
        return (0 until rows.length()).mapNotNull { index ->
            val row = rows.getJSONArray(index)
            val name = cleanName(row.getString(0))
            val hash = row.getString(1).takeIf(infoHash::matches) ?: return@mapNotNull null
            val bytes = row.optLong(2, 0).takeIf { it > 0 }
            TorznabReference(name, hash, bytes)
        }
    }

    private fun saveSnapshot(id: String, label: String, rows: List<TorznabReference>): LocalTorznabCatalogue {
        val indexedRows = rows.mapNotNull { (name, hash, bytes) ->
            val identity = fileIdentity(name) ?: return@mapNotNull null
            val altKey = identity.imdb?.let { lookupKey(identity, it) }.orEmpty()
            "${lookupKey(identity, lookupTitle(identity.title))}\t$altKey\t${JSONArray(listOf(name, hash, bytes))}"
        }
        if (id != feedId && indexedRows.isEmpty()) throw ProviderFailure("This catalogue has no usable torrent titles with a hash or magnet.",
            problem = ProviderProblem.FILE)
        val catalogue = LocalTorznabCatalogue(id, label, indexedRows.size)
        synchronized(storageLock) {
            scope.check()
            if (id != feedId && snapshotFiles().count { it.nameWithoutExtension != feedId } >= maxCatalogues) throw catalogueLimit()
            val header = JSONObject().put("label", catalogue.label).put("count", catalogue.entries)
            writeAtomically(File(directory, "${catalogue.id}.jsonl")) { stream ->
                val writer = stream.bufferedWriter(Charsets.UTF_8)
                writer.appendLine(header.toString())
                indexedRows.forEach { writer.appendLine(it) }
                writer.flush()
                scope.check()
            }
        }
        return catalogue
    }

    fun references(identity: TitleIdentity) = references(identity, snapshotFiles())

    fun importedReferences(identity: TitleIdentity) = references(identity, snapshotFiles().filter { it.nameWithoutExtension != feedId })

    fun feedReferences(identity: TitleIdentity) = references(identity, snapshotFiles().filter { it.nameWithoutExtension == feedId })

    private fun references(identity: TitleIdentity, snapshots: List<File>): List<TorznabReference> {
        val titleKey = lookupKey(identity, lookupTitle(identity.title))
        val imdbKey = identity.imdb?.let { lookupKey(identity, it) }
        val verified = linkedMapOf<String, TorznabReference>()
        val possible = linkedMapOf<String, TorznabReference>()
        for (snapshot in snapshots) {
            readSnapshot(snapshot) { reader ->
                reader.readLine() ?: throw invalidSnapshot()
                reader.lineSequence().takeWhile { verified.size < maxResults }.forEach { line ->
                    scope.check()
                    val first = line.indexOf('\t')
                    val second = line.indexOf('\t', first + 1)
                    if (first < 0 || second < 0) throw invalidSnapshot()
                    if (line.substring(0, first) != titleKey &&
                        (imdbKey == null || line.substring(first + 1, second) != imdbKey)) return@forEach
                    val row = JSONArray(line.substring(second + 1))
                    val title = row.getString(0)
                    val match = fileIdentity(title)?.let(identity::playMatch) ?: return@forEach
                    val candidates = if (match == PlayMatch.VERIFIED) verified else possible
                    val hash = row.getString(1)
                    if (candidates.size < maxResults) {
                        candidates.putIfAbsent(hash, TorznabReference(title, hash, row.optLong(2, 0).takeIf { it > 0 }))
                    }
                }
            }
            if (verified.size == maxResults) break
        }
        return (verified.values.asSequence() + possible.values.asSequence()).distinctBy(TorznabReference::hash)
            .take(maxResults).toList()
    }

    private fun snapshotFiles() = directory.listFiles { file -> file.extension == "jsonl" &&
        (file.nameWithoutExtension == feedId || catalogueId.matches(file.nameWithoutExtension)) }?.sortedBy(File::getName).orEmpty()

    private fun <T> readSnapshot(file: File, read: (java.io.BufferedReader) -> T): T? = try {
        file.bufferedReader().use(read)
    } catch (_: IOException) {
        // Removal can overlap a lookup that already captured the file list.
        if (file.exists()) throw invalidSnapshot()
        null
    } catch (_: JSONException) {
        throw invalidSnapshot()
    }

    private fun parseFeed(input: ByteArray): JSONObject {
        val script = File(app.noBackupFilesDir, "orbit_local_discovery.py")
        val process = try {
            synchronized(storageLock) {
                writeAtomically(script) { stream -> app.assets.open(script.name).use { it.copyTo(stream) } }
            }
            val builder = AndroidYoutubeRuntime(app).pythonProcess("-B", "-S", script.absolutePath)
                .redirectError(File("/dev/null")).apply { environment().remove("PYTHONPATH") }
            scope.check()
            builder.start()
        } catch (_: IOException) {
            scope.check()
            throw runtimeFailure()
        }
        val timedOut = AtomicBoolean()
        val deadline = scope.after(12_000) {
            timedOut.set(true)
            process.destroyForcibly()
        }
        try {
            val detach = scope.onCancellation { process.destroyForcibly() }
            try {
                process.outputStream.use { it.write(input) }
                val output = process.inputStream.use { it.readNBytes(maxOutput + 1) }
                if (output.size > maxOutput || process.waitFor() != 0) throw runtimeFailure()
                scope.check()
                return JSONObject(output.toString(Charsets.UTF_8))
            } finally {
                detach()
            }
        } catch (_: IOException) {
            scope.check()
            if (timedOut.get()) throw ProviderFailure("The local catalogue parser timed out.", problem = ProviderProblem.TIMEOUT)
            throw runtimeFailure()
        } catch (_: JSONException) {
            throw runtimeFailure()
        } finally {
            deadline.cancel(false)
            if (process.isAlive) process.destroyForcibly()
        }
    }

    private fun writeAtomically(file: File, write: (java.io.FileOutputStream) -> Unit) {
        val atom = AtomicFile(file)
        val stream = atom.startWrite()
        try {
            write(stream)
            atom.finishWrite(stream)
        } catch (failure: Throwable) {
            atom.failWrite(stream)
            throw failure
        }
    }

    private fun lookupKey(identity: TitleIdentity, title: String) = "${identity.season}:${identity.episode}:$title"
    private fun catalogueLimit() = ProviderFailure("Remove a local catalogue before importing another (maximum 8).",
        problem = ProviderProblem.CONFIGURATION)
    private fun invalidSnapshot() = ProviderFailure("A local catalogue is unreadable. Remove it and import the source again.",
        problem = ProviderProblem.INCOMPATIBLE)
    private fun runtimeFailure() = ProviderFailure("Android could not run the local catalogue parser.",
        problem = ProviderProblem.RUNTIME)

    companion object {
        const val feedId = "subscribed-feed"
        const val maxCatalogues = 8
        const val maxInput = 2 * 1024 * 1024
        const val maxOutput = 3 * 1024 * 1024
        const val maxResults = 60
        val catalogueId = Regex("[0-9a-f-]{36}")
        val infoHash = Regex("[0-9a-f]{40}")
        val storageLock = Any()
    }
}
