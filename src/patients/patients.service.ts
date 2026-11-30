import { Injectable, NotFoundException } from '@nestjs/common'; import { InjectModel } from '@nestjs/mongoose'; import { Model } from 'mongoose'; import { Patient, PatientDocument } from './schemas/patient.schema';
@Injectable() export class PatientsService {
 constructor(@InjectModel(Patient.name) private model:Model<PatientDocument>){}
 async me(userId:string){const p=await this.model.findOne({user:userId}).populate('user','email role');if(!p)throw new NotFoundException('Patient profile not found');return p;}
 async update(userId:string,dto:Record<string,unknown>){const allowed=['firstName','lastName','phone','dateOfBirth','gender','address'];const update:Record<string,unknown>={};for(const key of allowed){if(Object.prototype.hasOwnProperty.call(dto,key))update[key]=dto[key];}const p=await this.model.findOneAndUpdate({user:userId},{$set:update},{new:true,runValidators:true}).populate('user','email role');if(!p)throw new NotFoundException('Patient profile not found');return p;}
}
