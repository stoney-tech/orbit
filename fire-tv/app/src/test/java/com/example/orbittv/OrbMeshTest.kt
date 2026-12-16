package com.example.orbittv

import org.junit.Assert.*
import org.junit.Test

class OrbMeshTest {
    @Test fun projectionReusesArraysAndEveryMeshObjectWithoutAComparator() {
        val mesh = OrbitMotionView.OrbMesh()
        val points = mesh.points
        val faces = mesh.faces
        val edges = mesh.edges
        val originalPoints = points.copyOf()
        val originalFaces = faces.toSet()
        val originalEdges = edges.copyOf()
        assertEquals(12, points.size)
        assertEquals(20, faces.size)
        assertEquals(30, edges.size)
        repeat(360) { frame ->
            mesh.project(240f, 120f, 110f, frame / 15.0)
            assertSame(points, mesh.points)
            assertSame(faces, mesh.faces)
            assertSame(edges, mesh.edges)
            for (i in points.indices) assertSame(originalPoints[i], points[i])
            for (i in edges.indices) assertSame(originalEdges[i], edges[i])
            assertEquals(originalFaces, faces.toSet())
        }
        // Check the JVM helper itself for a return to generic comparator-based sorting.
        val type = mesh.javaClass
        val bytes = checkNotNull(type.getResourceAsStream("/" + type.name.replace('.', '/') + ".class"))
            .use { it.readBytes() }
        assertFalse(bytes.toString(Charsets.ISO_8859_1).contains("java/util/Comparator"))
    }

    @Test fun inPlaceOrderingMatchesOriginalStableSortAcrossRotations() {
        val mesh = OrbitMotionView.OrbMesh()
        val reference = mesh.faces.toMutableList()
        val byDepth = compareByDescending<OrbitMotionView.OrbMesh.Face> {
            (mesh.points[it.a].z + mesh.points[it.b].z + mesh.points[it.c].z) / 3
        }
        repeat(720) { frame ->
            mesh.project(320f, 160f, 150f, frame / 30.0)
            reference.sortWith(byDepth)
            for (i in reference.indices) assertSame(reference[i], mesh.faces[i])
        }
    }
}
