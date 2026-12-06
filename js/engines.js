import { SAATY_RI_TABLE, DEFAULT_ALTERNATIVE_PAIRWISE_MATRICES } from './data.js';

export function calculateSAW(alternatives, criteria, customWeights) {
  if (!alternatives.length || !criteria.length) {
    return { evaluations: [], minMaxPerCriterion: {}, normalizedWeights: {} };
  }

  const minMaxPerCriterion = {};
  for (const crit of criteria) {
    const values = alternatives.map((alt) => alt.scores[crit.id] ?? 0);
    const minVal = values.length > 0 ? Math.min(...values) : 0;
    const maxVal = values.length > 0 ? Math.max(...values) : 1;
    minMaxPerCriterion[crit.id] = {
      min: minVal <= 0 ? 0.0001 : minVal,
      max: maxVal <= 0 ? 1 : maxVal,
    };
  }

  const rawWeights = {};
  let totalWeight = 0;
  for (const crit of criteria) {
    const w = customWeights && customWeights[crit.id] !== undefined
      ? Number(customWeights[crit.id])
      : Number(crit.weight);
    const validW = Number.isNaN(w) || w < 0 ? 0 : w;
    rawWeights[crit.id] = validW;
    totalWeight += validW;
  }

  const normalizedWeights = {};
  for (const crit of criteria) {
    normalizedWeights[crit.id] = totalWeight > 0 ? rawWeights[crit.id] / totalWeight : 1 / criteria.length;
  }

  const evaluations = alternatives.map((alt) => {
    const rawScores = {};
    const normalizedScores = {};
    let finalScore = 0;

    for (const crit of criteria) {
      const x_ij = alt.scores[crit.id] ?? 0;
      rawScores[crit.id] = x_ij;
      const { min, max } = minMaxPerCriterion[crit.id];

      let r_ij = 0;
      if (crit.type === 'benefit') {
        r_ij = max > 0 ? x_ij / max : 0;
      } else {
        const safeX = x_ij <= 0 ? 0.0001 : x_ij;
        r_ij = min / safeX;
      }

      r_ij = Math.max(0, Math.min(1, r_ij));
      normalizedScores[crit.id] = r_ij;
      finalScore += (normalizedWeights[crit.id] ?? 0) * r_ij;
    }

    return {
      alternativeId: alt.id,
      code: alt.code,
      name: alt.name,
      location: alt.location,
      rawScores,
      normalizedScores,
      finalScore: Number(finalScore.toFixed(4)),
      rank: 0,
    };
  });

  evaluations.sort((a, b) => b.finalScore - a.finalScore);
  evaluations.forEach((item, index) => {
    item.rank = index + 1;
  });

  return { evaluations, minMaxPerCriterion, normalizedWeights };
}

export function sanitizePairwiseMatrix(rawMatrix, n) {
  const matrix = [];
  for (let i = 0; i < n; i++) {
    matrix[i] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) {
        matrix[i][j] = 1;
      } else if (rawMatrix[i] && rawMatrix[i][j] !== undefined && rawMatrix[i][j] > 0) {
        matrix[i][j] = rawMatrix[i][j];
      } else {
        matrix[i][j] = 1;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && matrix[i][j] !== 1 && matrix[j][i] === 1) {
        matrix[j][i] = Number((1 / matrix[i][j]).toFixed(4));
      }
    }
  }
  return matrix;
}

export function calculateConsistency(matrix, weightsArr, n) {
  const weightedSumVector = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      sum += matrix[i][j] * weightsArr[j];
    }
    weightedSumVector[i] = sum;
  }

  const consistencyVector = [];
  for (let i = 0; i < n; i++) {
    consistencyVector[i] = weightsArr[i] > 0 ? weightedSumVector[i] / weightsArr[i] : n;
  }

  const lambdaMax = consistencyVector.reduce((acc, val) => acc + val, 0) / n;
  const ci = n > 1 ? (lambdaMax - n) / (n - 1) : 0;
  const ri = SAATY_RI_TABLE[n] ?? 1.24;
  const cr = n <= 2 || ri === 0 ? 0 : ci / ri;
  const isConsistent = cr <= 0.10;

  return {
    weightedSumVector,
    consistencyVector,
    consistency: {
      lambdaMax: Number(lambdaMax.toFixed(4)),
      ci: Number(ci.toFixed(4)),
      ri,
      cr: Number(cr.toFixed(4)),
      isConsistent,
      statusMessage: isConsistent
        ? `Nilai CR = ${cr.toFixed(4)} <= 0.10. Matriks perbandingan berpasangan KONSISTEN dan valid untuk pengambilan keputusan.`
        : `Nilai CR = ${cr.toFixed(4)} > 0.10. Matriks TIDAK KONSISTEN. Sebaiknya tinjau kembali nilai perbandingan antar elemen yang saling bertentangan.`,
    },
  };
}

export function calculateAHP(pairwiseMatrix, criteria, alternatives, customAltMatrices) {
  const n = criteria.length;
  const m = alternatives.length;

  if (n === 0 || m === 0) {
    return {
      matrix: [],
      criteriaIds: [],
      columnSums: [],
      normalizedMatrix: [],
      weights: {},
      weightedSumVector: [],
      consistencyVector: [],
      consistency: {
        lambdaMax: 0,
        ci: 0,
        ri: 0,
        cr: 0,
        isConsistent: true,
        statusMessage: 'Kriteria / Alternatif kosong.',
      },
      alternativeMatrices: {},
      alternativeColumnSums: {},
      alternativeNormalizedMatrices: {},
      alternativeLocalPriorities: {},
      alternativeConsistency: {},
      combinedAlternativeMatrix: [],
      evaluations: [],
    };
  }

  const matrix = [];
  for (let i = 0; i < n; i++) {
    matrix[i] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) {
        matrix[i][j] = 1;
      } else if (i < j) {
        const val = pairwiseMatrix[i] && pairwiseMatrix[i][j] ? pairwiseMatrix[i][j] : 1;
        matrix[i][j] = val;
      } else {
        const upperVal = matrix[j][i] || 1;
        matrix[i][j] = Number((1 / upperVal).toFixed(4));
      }
    }
  }

  const columnSums = Array(n).fill(0);
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += matrix[i][j];
    }
    columnSums[j] = sum;
  }

  const normalizedMatrix = [];
  for (let i = 0; i < n; i++) {
    normalizedMatrix[i] = [];
    for (let j = 0; j < n; j++) {
      normalizedMatrix[i][j] = columnSums[j] > 0 ? matrix[i][j] / columnSums[j] : 1 / n;
    }
  }

  const weightsArr = [];
  const weightsMap = {};
  for (let i = 0; i < n; i++) {
    let rowSum = 0;
    for (let j = 0; j < n; j++) {
      rowSum += normalizedMatrix[i][j];
    }
    const w = rowSum / n;
    weightsArr[i] = w;
    weightsMap[criteria[i].id] = Number(w.toFixed(4));
  }

  const { weightedSumVector, consistencyVector, consistency } = calculateConsistency(matrix, weightsArr, n);

  const alternativeMatrices = {};
  const alternativeColumnSums = {};
  const alternativeNormalizedMatrices = {};
  const alternativeLocalPriorities = {};
  const alternativeConsistency = {};

  const combinedAlternativeMatrix = Array(m).fill(0).map(() => Array(n).fill(0));

  criteria.forEach((crit, j) => {
    let altMatrix;
    if (customAltMatrices && customAltMatrices[crit.id] && customAltMatrices[crit.id].length === m) {
      altMatrix = sanitizePairwiseMatrix(customAltMatrices[crit.id], m);
    } else if (DEFAULT_ALTERNATIVE_PAIRWISE_MATRICES[crit.id] && m === 6) {
      altMatrix = sanitizePairwiseMatrix(DEFAULT_ALTERNATIVE_PAIRWISE_MATRICES[crit.id], m);
    } else {
      altMatrix = Array(m).fill(0).map(() => Array(m).fill(1));
      for (let r = 0; r < m; r++) {
        for (let c = 0; c < m; c++) {
          if (r === c) {
            altMatrix[r][c] = 1;
          } else {
            const sR = alternatives[r].scores[crit.id] || 1;
            const sC = alternatives[c].scores[crit.id] || 1;
            const ratio = crit.type === 'cost' ? sC / sR : sR / sC;
            altMatrix[r][c] = Number(ratio.toFixed(4));
          }
        }
      }
    }
    alternativeMatrices[crit.id] = altMatrix;

    const altColSums = Array(m).fill(0);
    for (let c = 0; c < m; c++) {
      let sum = 0;
      for (let r = 0; r < m; r++) {
        sum += altMatrix[r][c];
      }
      altColSums[c] = sum;
    }
    alternativeColumnSums[crit.id] = altColSums;

    const altNormMatrix = [];
    for (let r = 0; r < m; r++) {
      altNormMatrix[r] = [];
      for (let c = 0; c < m; c++) {
        altNormMatrix[r][c] = altColSums[c] > 0 ? altMatrix[r][c] / altColSums[c] : 1 / m;
      }
    }
    alternativeNormalizedMatrices[crit.id] = altNormMatrix;

    const localPriority = [];
    for (let r = 0; r < m; r++) {
      let rowSum = 0;
      for (let c = 0; c < m; c++) {
        rowSum += altNormMatrix[r][c];
      }
      const p = rowSum / m;
      localPriority[r] = p;
      combinedAlternativeMatrix[r][j] = p;
    }
    alternativeLocalPriorities[crit.id] = localPriority;

    const { consistency: altCons } = calculateConsistency(altMatrix, localPriority, m);
    alternativeConsistency[crit.id] = altCons;
  });

  const rawEvaluations = alternatives.map((alt, i) => {
    let finalScore = 0;
    for (let j = 0; j < n; j++) {
      finalScore += combinedAlternativeMatrix[i][j] * weightsArr[j];
    }
    return {
      alternativeId: alt.id,
      code: alt.code,
      name: alt.name,
      location: alt.location,
      finalScore: Number(finalScore.toFixed(4)),
    };
  });

  const sortedEvaluations = [...rawEvaluations].sort((a, b) => b.finalScore - a.finalScore);
  const evaluations = rawEvaluations.map((item) => {
    const rank = sortedEvaluations.findIndex((s) => s.alternativeId === item.alternativeId) + 1;
    return { ...item, rank };
  });

  return {
    matrix,
    criteriaIds: criteria.map((c) => c.id),
    columnSums,
    normalizedMatrix,
    weights: weightsMap,
    weightedSumVector,
    consistencyVector,
    consistency,
    alternativeMatrices,
    alternativeColumnSums,
    alternativeNormalizedMatrices,
    alternativeLocalPriorities,
    alternativeConsistency,
    combinedAlternativeMatrix,
    evaluations,
  };
}

export function updatePairwiseCell(currentMatrix, i, j, value) {
  const safeVal = value > 0 ? value : 1;
  const newMatrix = currentMatrix.map((row) => [...row]);
  newMatrix[i][j] = safeVal;
  newMatrix[j][i] = Number((1 / safeVal).toFixed(4));
  return newMatrix;
}

export function updateAlternativePairwiseCell(currentAltMatrices, critId, i, j, value) {
  const current = currentAltMatrices[critId] || DEFAULT_ALTERNATIVE_PAIRWISE_MATRICES[critId];
  if (!current) return currentAltMatrices;

  const updatedMatrix = updatePairwiseCell(current, i, j, value);
  return {
    ...currentAltMatrices,
    [critId]: updatedMatrix,
  };
}

export function generateComparison(alternatives, sawResult, ahpResult, criteria) {
  const sawMap = new Map(sawResult.evaluations.map((e) => [e.alternativeId, e]));
  const ahpMap = new Map(ahpResult.evaluations.map((e) => [e.alternativeId, e]));

  const items = alternatives.map((alt) => {
    const s = sawMap.get(alt.id);
    const a = ahpMap.get(alt.id);
    const sawScore = s ? s.finalScore : 0;
    const sawRank = s ? s.rank : 99;
    const ahpScore = a ? a.finalScore : 0;
    const ahpRank = a ? a.rank : 99;

    return {
      alternativeId: alt.id,
      code: alt.code,
      name: alt.name,
      location: alt.location,
      sawScore,
      sawRank,
      ahpScore,
      ahpRank,
      rankDiff: sawRank - ahpRank,
      isBestInBoth: sawRank === 1 && ahpRank === 1,
    };
  });

  const topSaw = sawResult.evaluations.find((e) => e.rank === 1) || sawResult.evaluations[0];
  const topAhp = ahpResult.evaluations.find((e) => e.rank === 1) || ahpResult.evaluations[0];
  const agreement = topSaw && topAhp && topSaw.alternativeId === topAhp.alternativeId;

  const bestAlternative = topAhp
    ? {
        name: topAhp.name,
        code: topAhp.code,
        location: topAhp.location,
        sawRank: topSaw?.alternativeId === topAhp.alternativeId ? 1 : (sawMap.get(topAhp.alternativeId)?.rank ?? 0),
        ahpRank: 1,
        agreement: Boolean(agreement),
      }
    : {
        name: '-',
        code: '-',
        location: '-',
        sawRank: 0,
        ahpRank: 0,
        agreement: false,
      };

  let sameRankCount = 0;
  items.forEach((item) => {
    if (item.sawRank === item.ahpRank) sameRankCount++;
  });
  const consensusRate = items.length > 0 ? Math.round((sameRankCount / items.length) * 100) : 0;

  const rankMovers = items
    .filter((item) => item.sawRank !== item.ahpRank)
    .map((item) => {
      const direction = item.ahpRank < item.sawRank ? 'up' : item.ahpRank > item.sawRank ? 'down' : 'same';
      const explanation =
        direction === 'up'
          ? `Naik ${Math.abs(item.sawRank - item.ahpRank)} peringkat di AHP karena memiliki keunggulan pada kriteria yang diberi bobot lebih tinggi oleh matriks Saaty.`
          : `Turun ${Math.abs(item.sawRank - item.ahpRank)} peringkat di AHP karena kriteria pendukung terbesarnya memiliki bobot lebih rendah dalam matriks perbandingan berpasangan.`;

      return {
        alternativeName: item.name,
        code: item.code,
        fromSaw: item.sawRank,
        toAhp: item.ahpRank,
        direction,
        explanation,
      };
    });

  const weightComparison = criteria.map((crit) => {
    const sawW = sawResult.normalizedWeights[crit.id] ?? 0;
    const ahpW = ahpResult.weights[crit.id] ?? 0;
    return {
      criterionId: crit.id,
      criterionCode: crit.code,
      criterionName: crit.name,
      sawWeight: Number(sawW.toFixed(4)),
      ahpWeight: Number(ahpW.toFixed(4)),
      diff: Number((ahpW - sawW).toFixed(4)),
    };
  });

  let executiveRecommendation = '';
  if (agreement && topAhp) {
    executiveRecommendation = `Kedua metode (SAW & AHP) bermufakat mutlak memilih "${topAhp.name}" (${topAhp.location}) sebagai rekomendasi peringkat pertama dengan skor SAW ${topSaw.finalScore.toFixed(4)} dan AHP ${topAhp.finalScore.toFixed(4)}. Rekomendasi ini memiliki tingkat objektivitas dan stabilitas matematis yang sangat kokoh.`;
  } else if (topAhp && topSaw) {
    executiveRecommendation = `Terdapat variasi preferensi: Metode SAW memprioritaskan "${topSaw.name}" (Skor ${topSaw.finalScore.toFixed(4)}), sedangkan AHP memprioritaskan "${topAhp.name}" (Skor ${topAhp.finalScore.toFixed(4)}). Perbedaan ini disebabkan oleh pembobotan kriteria teruji Saaty yang lebih menonjolkan kriteria inti dibanding estimasi linear SAW. Disarankan memilih "${topAhp.name}" jika mengedepankan presisi multi-kriteria berbasis hirarki.`;
  } else {
    executiveRecommendation = 'Belum ada data alternatif yang dievaluasi.';
  }

  return {
    items,
    insight: {
      bestAlternative,
      consensusRate,
      rankMovers,
      weightComparison,
      executiveRecommendation,
    },
  };
}
