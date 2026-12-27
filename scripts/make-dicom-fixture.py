"""Writes tests/fixtures/oct.dcm: a synthetic 3-frame volume. It contains no patient data."""
import numpy as np
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, generate_uid

ds = Dataset(); ds.file_meta = FileMetaDataset()
ds.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
ds.file_meta.MediaStorageSOPClassUID = ds.SOPClassUID = "1.2.840.10008.5.1.4.1.1.77.1.5.4"
ds.file_meta.MediaStorageSOPInstanceUID = ds.SOPInstanceUID = generate_uid()
ds.PatientName, ds.PatientID, ds.StudyDate, ds.Modality, ds.ImageLaterality = "Phantom^Eye", "P-1", "20260102", "OPT", "L"
ds.Rows, ds.Columns, ds.NumberOfFrames, ds.SamplesPerPixel = 32, 64, 3, 1
ds.PhotometricInterpretation, ds.BitsAllocated, ds.BitsStored, ds.HighBit, ds.PixelRepresentation = "MONOCHROME2", 16, 16, 15, 0
row = np.linspace(0, 4000, 64, dtype="<u2")
ds.PixelData = np.stack([np.tile(row * 0, (32, 1)), np.tile(row, (32, 1)), np.tile(row * 0, (32, 1))]).astype("<u2").tobytes()
ds.save_as("tests/fixtures/oct.dcm", enforce_file_format=True)
